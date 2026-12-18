//! make-engine run logs, read-only. Logs can be gigabytes, so they're never
//! sent to the app whole: a log is read once, in chunks, into a compact index
//! (where each line starts, its time and its entry), and the app asks for
//! what it shows: the entry list, one entry's lines (repeats collapsed), or
//! search counts. Lines are read back from the file by offset when needed.
//!
//! Every line is `[HH:MM:SS.mmm][LEVEL]|source| > message`. Source is
//! `[site][TASK-NNNN]` (a task) or a plain word such as `CsvUtil` (a program
//! source). Times carry no date: it comes from the file name
//! (`app-YYYY-MM-DD_HH-MM-SS.log`), and a day is added whenever the time drops
//! by more than 12 hours (midnight). A line that doesn't match belongs to the
//! line before it (e.g. a stack trace). Empty lines are skipped.
//!
//! Times are "wall clock" ms: the date and time as written, counted as if in
//! UTC, so the app shows them back exactly as in the file.

use regex::bytes::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const ROLLOVER_MS: i64 = DAY_MS / 2;
/// Lines that come before any parseable line.
pub const PREAMBLE_ID: &str = "(start of file)";
const READ_BUF: usize = 1 << 22;
/// A line with no site (program lines).
const NO_SITE: u32 = u32::MAX;

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Task,
    Program,
}

/// A task or program source and where its lines are.
#[derive(Debug)]
struct Entry {
    id: String,
    kind: EntryKind,
    sites: Vec<String>,
    first_ms: i64,
    last_ms: i64,
    /// Indexes into the log's lines, oldest first (ties in file order).
    lines: Vec<u32>,
    sorted: bool,
}

/// One log, read once. About 32 bytes per line.
#[derive(Debug)]
pub struct LogIndex {
    size: u64,
    modified_ms: u64,
    start_ms: Option<i64>,
    multi_day: bool,
    /// Byte offset of each line's first byte.
    line_start: Vec<u64>,
    /// Length of each line, without its line ending.
    line_len: Vec<u32>,
    /// Each line's time, in ms after `base`.
    line_ms: Vec<i64>,
    /// Each line's entry.
    line_entry: Vec<u32>,
    /// Each line's site (an index into `sites`), or NO_SITE. A line that doesn't match the
    /// format has the site of the line before it.
    line_site: Vec<u32>,
    /// Every site in the log, in order of first appearance.
    sites: Vec<String>,
    base: i64,
    entries: Vec<Entry>,
}

// ---- What the app gets ----

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntrySummary {
    pub id: String,
    pub kind: EntryKind,
    pub sites: Vec<String>,
    pub first_ms: i64,
    pub last_ms: i64,
    pub line_count: u32,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogSummary {
    pub start_ms: Option<i64>,
    pub multi_day: bool,
    pub line_count: u64,
    /// In file order of first appearance; the app sorts them.
    pub entries: Vec<EntrySummary>,
}

/// Back-to-back lines with the same level and message.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LineGroup {
    pub level: String,
    pub message: String,
    pub continuation: bool,
    pub first_ms: i64,
    pub last_ms: i64,
    /// Where the group's lines start among the entry's (filtered) lines, and how many.
    pub start: u32,
    pub count: u32,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    /// The line's place among the log's non-empty lines.
    pub index: u32,
    pub ms: i64,
    pub level: String,
    pub message: String,
    pub continuation: bool,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryMatches {
    pub id: String,
    pub kind: EntryKind,
    pub count: u32,
    /// The same count split by site (tasks only).
    pub sites: Vec<SiteMatches>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SiteMatches {
    pub site: String,
    pub count: u32,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub matches: Vec<EntryMatches>,
    pub line_count: u64,
}

// ---- Parsing ----

/// Start time from a log file name like `app-2026-12-10_23-44-52.log` (wall-clock ms).
pub fn start_from_name(name: &str) -> Option<i64> {
    let b = name.as_bytes();
    let digits = |s: &[u8]| s.iter().all(u8::is_ascii_digit);
    let num = |s: &[u8]| s.iter().fold(0i64, |n, d| n * 10 + (d - b'0') as i64);
    // YYYY-MM-DD_HH-MM-SS
    for i in 0..b.len().saturating_sub(18) {
        let w = &b[i..i + 19];
        let seps = w[4] == b'-' && w[7] == b'-' && w[10] == b'_' && w[13] == b'-' && w[16] == b'-';
        let parts = [&w[0..4], &w[5..7], &w[8..10], &w[11..13], &w[14..16], &w[17..19]];
        if !seps || !parts.iter().all(|p| digits(p)) {
            continue;
        }
        let [y, mo, d, h, mi, s] = parts.map(num);
        if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 59 {
            return None;
        }
        return Some(days_from_civil(y, mo, d) * DAY_MS + ((h * 60 + mi) * 60 + s) * 1000);
    }
    None
}

/// Days since 1970-01-01 (proleptic Gregorian), like JavaScript's Date.UTC.
/// A day past the month's end rolls over, as Date.UTC does.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// A parsed line: time of day, level, source and message, as byte ranges of the line.
struct Parsed<'a> {
    tod: i64,
    level: &'a [u8],
    source: &'a [u8],
    message: &'a [u8],
}

/// `[HH:MM:SS.mmm][LEVEL]|source| > message`; None if the line doesn't match.
fn parse_line(l: &[u8]) -> Option<Parsed<'_>> {
    if l.len() < 17 || l[0] != b'[' || l[3] != b':' || l[6] != b':' || l[9] != b'.' || l[13] != b']' || l[14] != b'[' {
        return None;
    }
    let d = |i: usize| -> Option<i64> { l[i].is_ascii_digit().then(|| (l[i] - b'0') as i64) };
    let two = |i: usize| Some(d(i)? * 10 + d(i + 1)?);
    let (h, m, s) = (two(1)?, two(4)?, two(7)?);
    let ms = d(10)? * 100 + d(11)? * 10 + d(12)?;
    let mut i = 15;
    while i < l.len() && l[i].is_ascii_uppercase() {
        i += 1;
    }
    if i == 15 || i + 1 >= l.len() || l[i] != b']' || l[i + 1] != b'|' {
        return None;
    }
    let level = &l[15..i];
    let src_start = i + 2;
    // The source ends at the first "| >".
    let rel = l[src_start..].windows(3).position(|w| w == b"| >")?;
    let source = &l[src_start..src_start + rel];
    let mut msg = src_start + rel + 3;
    if l.get(msg) == Some(&b' ') {
        msg += 1;
    }
    Some(Parsed { tod: ((h * 60 + m) * 60 + s) * 1000 + ms, level, source, message: &l[msg..] })
}

/// `[site][TASK-0001]` → (site, task ID): `[`, a site without `]`, `][`, an ID without `]`, `]`.
fn task_source(s: &[u8]) -> Option<(&[u8], &[u8])> {
    if s.len() < 4 || s[0] != b'[' || s[s.len() - 1] != b']' {
        return None;
    }
    let close = 1 + s[1..].iter().position(|&b| b == b']')?;
    if close + 1 >= s.len() - 1 || s[close + 1] != b'[' {
        return None;
    }
    let (site, id) = (&s[1..close], &s[close + 2..s.len() - 1]);
    if id.contains(&b']') {
        return None;
    }
    Some((site, id))
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

impl LogIndex {
    /// Reads a log from `reader` (its file name gives the date).
    pub fn build(mut reader: impl BufRead, name: &str, size: u64, modified_ms: u64) -> io::Result<LogIndex> {
        let start_ms = start_from_name(name);
        let base = start_ms.map_or(0, |s| s.div_euclid(DAY_MS) * DAY_MS);
        let mut idx = LogIndex {
            size,
            modified_ms,
            start_ms,
            multi_day: false,
            line_start: Vec::new(),
            line_len: Vec::new(),
            line_ms: Vec::new(),
            line_entry: Vec::new(),
            line_site: Vec::new(),
            sites: Vec::new(),
            base,
            entries: Vec::new(),
        };
        let mut by_key: HashMap<(EntryKind, Vec<u8>), u32> = HashMap::new();
        let mut buf = Vec::with_capacity(4096);
        let mut offset: u64 = 0;
        let mut first = true;
        let mut day: i64 = 0;
        let mut prev_tod: i64 = -1;
        let mut site_ids: HashMap<Vec<u8>, u32> = HashMap::new();
        let mut prev: Option<(u32, i64, u32)> = None; // entry, ms after base, site
        loop {
            buf.clear();
            let n = reader.read_until(b'\n', &mut buf)?;
            if n == 0 {
                break;
            }
            let line_offset = offset;
            offset += n as u64;
            let mut line: &[u8] = &buf;
            let mut start = line_offset;
            if first {
                first = false;
                if line.starts_with(&[0xEF, 0xBB, 0xBF]) {
                    line = &line[3..];
                    start += 3;
                }
            }
            if line.last() == Some(&b'\n') {
                line = &line[..line.len() - 1];
            }
            if line.last() == Some(&b'\r') {
                line = &line[..line.len() - 1];
            }
            if line.is_empty() {
                continue;
            }
            let (entry, ms, site_id) = match parse_line(line) {
                Some(p) => {
                    if prev_tod >= 0 && p.tod < prev_tod - ROLLOVER_MS {
                        day += 1;
                    }
                    prev_tod = p.tod;
                    let ms = day * DAY_MS + p.tod;
                    let (entry, site_id) = match task_source(p.source) {
                        Some((site, id)) => {
                            let e = idx.entry_for(&mut by_key, EntryKind::Task, id);
                            let sid = match site_ids.get(site) {
                                Some(&s) => s,
                                None => {
                                    let s = idx.sites.len() as u32;
                                    idx.sites.push(text(site));
                                    site_ids.insert(site.to_vec(), s);
                                    s
                                }
                            };
                            let name = &idx.sites[sid as usize];
                            if !idx.entries[e as usize].sites.contains(name) {
                                let name = name.clone();
                                idx.entries[e as usize].sites.push(name);
                            }
                            (e, sid)
                        }
                        None => (idx.entry_for(&mut by_key, EntryKind::Program, p.source), NO_SITE),
                    };
                    prev = Some((entry, ms, site_id));
                    (entry, ms, site_id)
                }
                None => match prev {
                    Some(p) => p,
                    None => (idx.entry_for(&mut by_key, EntryKind::Program, PREAMBLE_ID.as_bytes()), 0, NO_SITE),
                },
            };
            let i = idx.line_start.len() as u32;
            idx.line_start.push(start);
            idx.line_len.push(line.len().min(u32::MAX as usize) as u32);
            idx.line_ms.push(ms);
            idx.line_entry.push(entry);
            idx.line_site.push(site_id);
            let e = &mut idx.entries[entry as usize];
            if let Some(&last) = e.lines.last() {
                if idx.line_ms[last as usize] > ms {
                    e.sorted = false;
                }
            }
            e.lines.push(i);
        }
        idx.multi_day = start_ms.is_some() && day > 0;
        // Growing the lists leaves up to half of them unused; a big log keeps them for a while.
        idx.line_start.shrink_to_fit();
        idx.line_len.shrink_to_fit();
        idx.line_ms.shrink_to_fit();
        idx.line_entry.shrink_to_fit();
        idx.line_site.shrink_to_fit();
        for e in &mut idx.entries {
            e.lines.shrink_to_fit();
        }
        for e in &mut idx.entries {
            if !e.sorted {
                // Stable: equal times (and continuations) keep file order.
                let ms = &idx.line_ms;
                e.lines.sort_by_key(|&l| ms[l as usize]);
                e.sorted = true;
            }
            e.first_ms = base + idx.line_ms[e.lines[0] as usize];
            e.last_ms = base + idx.line_ms[*e.lines.last().unwrap() as usize];
        }
        Ok(idx)
    }

    fn entry_for(&mut self, by_key: &mut HashMap<(EntryKind, Vec<u8>), u32>, kind: EntryKind, id: &[u8]) -> u32 {
        if let Some(&e) = by_key.get(&(kind, id.to_vec())) {
            return e;
        }
        let e = self.entries.len() as u32;
        self.entries.push(Entry {
            id: text(id),
            kind,
            sites: Vec::new(),
            first_ms: 0,
            last_ms: 0,
            lines: Vec::new(),
            sorted: true,
        });
        by_key.insert((kind, id.to_vec()), e);
        e
    }

    pub fn open(path: &Path) -> io::Result<LogIndex> {
        let file = File::open(path)?;
        let meta = file.metadata()?;
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        LogIndex::build(BufReader::with_capacity(READ_BUF, file), &name, meta.len(), modified_ms(&meta))
    }

    pub fn summary(&self) -> LogSummary {
        LogSummary {
            start_ms: self.start_ms,
            multi_day: self.multi_day,
            line_count: self.line_start.len() as u64,
            entries: self
                .entries
                .iter()
                .map(|e| EntrySummary {
                    id: e.id.clone(),
                    kind: e.kind,
                    sites: e.sites.clone(),
                    first_ms: e.first_ms,
                    last_ms: e.last_ms,
                    line_count: e.lines.len() as u32,
                })
                .collect(),
        }
    }

    fn find(&self, kind: EntryKind, id: &str) -> io::Result<&Entry> {
        self.entries
            .iter()
            .find(|e| e.kind == kind && e.id == id)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no such task in this log"))
    }

    /// The bytes of the given lines (in the given order), read from `file`.
    fn read_lines<R: Read + Seek>(&self, file: &mut R, lines: &[u32]) -> io::Result<Vec<Vec<u8>>> {
        // Read in file order, so a run of nearby lines is one sequential read.
        let mut order: Vec<usize> = (0..lines.len()).collect();
        order.sort_by_key(|&k| self.line_start[lines[k] as usize]);
        let mut out = vec![Vec::new(); lines.len()];
        let mut reader = BufReader::with_capacity(1 << 16, file);
        let mut pos: Option<u64> = None;
        for k in order {
            let l = lines[k] as usize;
            let start = self.line_start[l];
            match pos {
                Some(p) if p == start => {}
                // Just ahead (the next line): skip within the buffer instead of reading again.
                Some(p) if start > p && start - p < (1 << 16) => reader.seek_relative((start - p) as i64)?,
                _ => {
                    reader.seek(SeekFrom::Start(start))?;
                }
            }
            let mut bytes = vec![0; self.line_len[l] as usize];
            reader.read_exact(&mut bytes)?;
            pos = Some(start + bytes.len() as u64);
            out[k] = bytes;
        }
        Ok(out)
    }

    /// An entry's lines oldest first, only those of `site` if given (none if the
    /// site isn't in the log or the entry is a program source).
    fn site_lines(&self, e: &Entry, site: Option<&str>) -> Vec<u32> {
        match site {
            None => e.lines.clone(),
            Some(name) => match self.sites.iter().position(|s| s == name) {
                Some(s) => e.lines.iter().copied().filter(|&l| self.line_site[l as usize] == s as u32).collect(),
                None => Vec::new(),
            },
        }
    }

    /// An entry's lines oldest first, only those of `site` and matching `query` if given.
    fn entry_lines<R: Read + Seek>(
        &self,
        file: &mut R,
        kind: EntryKind,
        id: &str,
        site: Option<&str>,
        query: Option<&Regex>,
    ) -> io::Result<(Vec<u32>, Vec<Vec<u8>>)> {
        let e = self.find(kind, id)?;
        let lines = self.site_lines(e, site);
        let bytes = self.read_lines(file, &lines)?;
        Ok(match query {
            None => (lines, bytes),
            Some(re) => lines.into_iter().zip(bytes).filter(|(_, b)| re.is_match(b)).unzip(),
        })
    }

    fn line(&self, index: u32, bytes: &[u8]) -> LogLine {
        let ms = self.base + self.line_ms[index as usize];
        match parse_line(bytes) {
            Some(p) => LogLine { index, ms, level: text(p.level), message: text(p.message), continuation: false },
            None => LogLine { index, ms, level: String::new(), message: text(bytes), continuation: true },
        }
    }

    /// An entry's lines oldest first, with back-to-back repeats (same level and message) as one group.
    pub fn timeline<R: Read + Seek>(&self, file: &mut R, kind: EntryKind, id: &str, site: Option<&str>, query: Option<&Regex>) -> io::Result<Vec<LineGroup>> {
        let (lines, bytes) = self.entry_lines(file, kind, id, site, query)?;
        let mut groups: Vec<LineGroup> = Vec::new();
        for (k, (&l, b)) in lines.iter().zip(&bytes).enumerate() {
            let line = self.line(l, b);
            match groups.last_mut() {
                Some(g) if g.level == line.level && g.message == line.message => {
                    g.count += 1;
                    g.last_ms = line.ms;
                }
                _ => groups.push(LineGroup {
                    level: line.level,
                    message: line.message,
                    continuation: line.continuation,
                    first_ms: line.ms,
                    last_ms: line.ms,
                    start: k as u32,
                    count: 1,
                }),
            }
        }
        Ok(groups)
    }

    /// Lines `start..start + count` of an entry's (filtered) lines, oldest first: an expanded group.
    pub fn lines<R: Read + Seek>(&self, file: &mut R, kind: EntryKind, id: &str, site: Option<&str>, query: Option<&Regex>, start: u32, count: u32) -> io::Result<Vec<LogLine>> {
        let e = self.find(kind, id)?;
        let picked: Vec<u32> = match query {
            None => self.site_lines(e, site).into_iter().skip(start as usize).take(count as usize).collect(),
            Some(_) => {
                let (lines, _) = self.entry_lines(file, kind, id, site, query)?;
                lines.into_iter().skip(start as usize).take(count as usize).collect()
            }
        };
        let bytes = self.read_lines(file, &picked)?;
        Ok(picked.iter().zip(&bytes).map(|(&l, b)| self.line(l, b)).collect())
    }

    /// Which entries have lines matching `re` (anywhere in the line). Stops with
    /// an error if `cancelled` turns true (a newer search started).
    ///
    /// The file is read in chunks of whole lines (about SEARCH_CHUNK bytes), each
    /// scanned in one pass: only where a match is found is its line looked up.
    /// Chunks are shared out over several threads, each with its own handle
    /// from `open`.
    pub fn search<R, F>(&self, open: F, re: &Regex, cancelled: &(dyn Fn() -> bool + Sync)) -> io::Result<SearchResult>
    where
        R: Read + Seek,
        F: Fn() -> io::Result<R> + Sync,
    {
        let chunks = self.chunks(SEARCH_CHUNK);
        let next = AtomicU64::new(0);
        let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).clamp(1, SEARCH_THREADS).min(chunks.len().max(1));
        let results: Vec<io::Result<(Counts, u64)>> = std::thread::scope(|scope| {
            let workers: Vec<_> = (0..threads)
                .map(|_| {
                    scope.spawn(|| -> io::Result<(Counts, u64)> {
                        let mut file = open()?;
                        let mut counts = Counts::new(self.entries.len());
                        let mut total = 0u64;
                        let mut buf = Vec::new();
                        loop {
                            let k = next.fetch_add(1, Ordering::Relaxed) as usize;
                            let Some(&(first, end)) = chunks.get(k) else { break };
                            if cancelled() {
                                return Err(io::Error::new(io::ErrorKind::Interrupted, "search cancelled"));
                            }
                            total += self.search_chunk(&mut file, &mut buf, first, end, re, &mut counts)?;
                        }
                        Ok((counts, total))
                    })
                })
                .collect();
            workers.into_iter().map(|w| w.join().expect("search thread panicked")).collect()
        });
        let mut counts = Counts::new(self.entries.len());
        let mut total = 0u64;
        for r in results {
            let (c, t) = r?;
            for (sum, n) in counts.entries.iter_mut().zip(c.entries) {
                *sum += n;
            }
            for (k, n) in c.by_site {
                *counts.by_site.entry(k).or_insert(0) += n;
            }
            total += t;
        }
        let mut per_entry: Vec<Vec<(u32, u32)>> = vec![Vec::new(); self.entries.len()];
        for ((e, s), n) in counts.by_site {
            per_entry[e as usize].push((s, n));
        }
        Ok(SearchResult {
            matches: self
                .entries
                .iter()
                .zip(counts.entries)
                .zip(per_entry)
                .filter(|((_, c), _)| *c > 0)
                .map(|((e, count), mut sites)| {
                    sites.sort_unstable();
                    let sites = sites.into_iter().map(|(s, count)| SiteMatches { site: self.sites[s as usize].clone(), count }).collect();
                    EntryMatches { id: e.id.clone(), kind: e.kind, count, sites }
                })
                .collect(),
            line_count: total,
        })
    }

    /// Runs of whole lines, each about `size` bytes (at least one line): (first line, end line).
    fn chunks(&self, size: u64) -> Vec<(usize, usize)> {
        let n = self.line_start.len();
        let mut out = Vec::new();
        let mut i = 0;
        while i < n {
            let from = self.line_start[i];
            // The first line at or past from + size, but always at least one line.
            let end = (i + 1).max(i + self.line_start[i..].partition_point(|&s| s < from + size));
            out.push((i, end));
            i = end;
        }
        out
    }

    /// Counts the matching lines of lines `first..end`, read at once; returns how many matched.
    fn search_chunk<R: Read + Seek>(
        &self,
        file: &mut R,
        buf: &mut Vec<u8>,
        first: usize,
        end: usize,
        re: &Regex,
        counts: &mut Counts,
    ) -> io::Result<u64> {
        let from = self.line_start[first];
        let to = self.line_start[end - 1] + self.line_len[end - 1] as u64;
        buf.resize((to - from) as usize, 0);
        file.seek(SeekFrom::Start(from))?;
        file.read_exact(buf)?;
        let starts = &self.line_start[first..end];
        let mut total = 0;
        let mut pos = 0;
        while pos < buf.len() {
            let Some(m) = re.find_at(buf, pos) else { break };
            let at = from + m.start() as u64;
            // The line the match starts in: the last one starting at or before it.
            let l = first + starts.partition_point(|&s| s <= at) - 1;
            let line_end = self.line_start[l] + self.line_len[l] as u64;
            if at >= line_end || from + m.end() as u64 > line_end {
                // In the line endings or skipped empty lines between lines (or past the line): not a line's text.
                pos = m.start() + 1;
                continue;
            }
            counts.entries[self.line_entry[l] as usize] += 1;
            if self.line_site[l] != NO_SITE {
                *counts.by_site.entry((self.line_entry[l], self.line_site[l])).or_insert(0) += 1;
            }
            total += 1;
            // A line counts once: go on from the next line.
            pos = (line_end - from) as usize;
        }
        Ok(total)
    }
}

/// Matching lines per entry, and per (entry, site).
struct Counts {
    entries: Vec<u32>,
    by_site: HashMap<(u32, u32), u32>,
}

impl Counts {
    fn new(entries: usize) -> Counts {
        Counts { entries: vec![0; entries], by_site: HashMap::new() }
    }
}

/// Bytes read and scanned at once by a search.
const SEARCH_CHUNK: u64 = 8 << 20;
/// At most this many threads search a log.
const SEARCH_THREADS: usize = 8;

fn modified_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Plain text, case-insensitive, no wildcards; None for empty text.
pub fn matcher(query: &str) -> Option<Regex> {
    let q = query.trim();
    if q.is_empty() {
        return None;
    }
    Regex::new(&format!("(?i){}", regex::escape(q))).ok()
}

/// The indexes of recently opened logs (the last few, to bound memory).
#[derive(Default)]
pub struct LogCache {
    open: Mutex<Vec<(String, Arc<LogIndex>)>>,
    search_generation: AtomicU64,
}

const KEEP: usize = 2;

impl LogCache {
    /// The log's index, read again if the file changed (size or modified time) since.
    pub fn index(&self, path: &str) -> io::Result<Arc<LogIndex>> {
        let meta = std::fs::metadata(path)?;
        let (size, modified) = (meta.len(), modified_ms(&meta));
        if let Some(i) = self.cached(path) {
            if i.size == size && i.modified_ms == modified {
                return Ok(i);
            }
        }
        let idx = Arc::new(LogIndex::open(Path::new(path))?);
        let mut open = self.open.lock().unwrap();
        open.retain(|(p, _)| p != path);
        open.push((path.to_string(), idx.clone()));
        while open.len() > KEEP {
            open.remove(0);
        }
        Ok(idx)
    }

    /// The index as last read, without checking the file (for reading its lines).
    pub fn current(&self, path: &str) -> io::Result<Arc<LogIndex>> {
        match self.cached(path) {
            Some(i) => Ok(i),
            None => self.index(path),
        }
    }

    fn cached(&self, path: &str) -> Option<Arc<LogIndex>> {
        self.open.lock().unwrap().iter().find(|(p, _)| p == path).map(|(_, i)| i.clone())
    }

    /// Starts a search; the returned check turns true once a newer one starts.
    pub fn new_search(&self) -> u64 {
        self.search_generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn is_current_search(&self, generation: u64) -> bool {
        self.search_generation.load(Ordering::SeqCst) == generation
    }
}

#[cfg(test)]
mod tests;
