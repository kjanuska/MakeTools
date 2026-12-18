use super::*;
use std::io::Cursor;

const NAME: &str = "app-2026-12-10_10-54-31.log";
const DEC10: i64 = 20_797 * DAY_MS; // 2026-12-10

fn at(h: i64, m: i64, s: i64, ms: i64) -> i64 {
    DEC10 + ((h * 60 + m) * 60 + s) * 1000 + ms
}

fn task(time: &str, id: &str, msg: &str) -> String {
    task_at(time, id, msg, "INFO", "us-supreme-com")
}
fn task_at(time: &str, id: &str, msg: &str, level: &str, site: &str) -> String {
    format!("[{time}][{level}]|[{site}][{id}]| > {msg}")
}
fn prog(time: &str, source: &str, msg: &str) -> String {
    format!("[{time}][ERROR]|{source}| > {msg}")
}
fn crlf(lines: &[String]) -> String {
    lines.iter().map(|l| format!("{l}\r\n")).collect()
}

fn index(text: &str, name: &str) -> LogIndex {
    LogIndex::build(Cursor::new(text.as_bytes()), name, text.len() as u64, 1).unwrap()
}
fn entry<'a>(s: &'a LogSummary, id: &str) -> &'a EntrySummary {
    s.entries.iter().find(|e| e.id == id).unwrap()
}
fn timeline(text: &str, name: &str, kind: EntryKind, id: &str, query: Option<&str>) -> Vec<LineGroup> {
    let idx = index(text, name);
    let re = query.and_then(matcher);
    idx.timeline(&mut Cursor::new(text.as_bytes()), kind, id, None, re.as_ref()).unwrap()
}
fn all_lines(text: &str, name: &str, kind: EntryKind, id: &str) -> Vec<LogLine> {
    let idx = index(text, name);
    idx.lines(&mut Cursor::new(text.as_bytes()), kind, id, None, None, 0, u32::MAX).unwrap()
}
/// (ms, level, message, continuation) of each line of an entry, oldest first.
fn lines_of(text: &str, kind: EntryKind, id: &str) -> Vec<(i64, String, String, bool)> {
    all_lines(text, NAME, kind, id).into_iter().map(|l| (l.ms, l.level, l.message, l.continuation)).collect()
}
fn messages(text: &str, id: &str) -> Vec<String> {
    lines_of(text, EntryKind::Task, id).into_iter().map(|l| l.2).collect()
}

// ---- file names ----

#[test]
fn start_from_the_file_name() {
    assert_eq!(start_from_name("app-2026-12-10_23-44-52.log"), Some(at(23, 44, 52, 0)));
    assert_eq!(start_from_name("app-1970-01-01_00-00-00.log"), Some(0));
    assert_eq!(start_from_name("app-2024-02-29_12-00-00.log"), Some(19_782 * DAY_MS + 12 * 3_600_000));
    assert_eq!(start_from_name("app.log"), None);
    assert_eq!(start_from_name("app-2026-13-10_23-44-52.log"), None);
    assert_eq!(start_from_name("app-2026-12-10_24-00-00.log"), None);
    assert_eq!(start_from_name("app-2026-12-10_23-44.log"), None);
}

// ---- parsing ----

#[test]
fn parses_task_and_program_lines() {
    let text = crlf(&[
        prog("10:54:36.016", "CsvUtil", "error building from 'funko.csv' record at line `1` -> `x`: invalid entries"),
        task("10:54:39.931", "TASK-0015", "init calculation"),
        task_at("10:54:40.002", "TASK-0015", "Failed 'x' -> out of stock", "WARN", "us-supreme-com"),
    ]);
    let s = index(&text, NAME).summary();
    assert_eq!(s.start_ms, Some(at(10, 54, 31, 0)));
    assert_eq!(s.line_count, 3);
    assert!(!s.multi_day);
    assert_eq!(
        entry(&s, "CsvUtil"),
        &EntrySummary {
            id: "CsvUtil".into(),
            kind: EntryKind::Program,
            sites: vec![],
            first_ms: at(10, 54, 36, 16),
            last_ms: at(10, 54, 36, 16),
            line_count: 1
        }
    );
    assert_eq!(
        entry(&s, "TASK-0015"),
        &EntrySummary {
            id: "TASK-0015".into(),
            kind: EntryKind::Task,
            sites: vec!["us-supreme-com".into()],
            first_ms: at(10, 54, 39, 931),
            last_ms: at(10, 54, 40, 2),
            line_count: 2
        }
    );
    assert_eq!(
        lines_of(&text, EntryKind::Program, "CsvUtil"),
        [(at(10, 54, 36, 16), "ERROR".into(), "error building from 'funko.csv' record at line `1` -> `x`: invalid entries".into(), false)]
    );
    assert_eq!(
        lines_of(&text, EntryKind::Task, "TASK-0015"),
        [
            (at(10, 54, 39, 931), "INFO".into(), "init calculation".into(), false),
            (at(10, 54, 40, 2), "WARN".into(), "Failed 'x' -> out of stock".into(), false),
        ]
    );
}

#[test]
fn groups_every_line_of_a_task_whatever_is_between() {
    let text = crlf(&[
        task("11:00:00.000", "TASK-0001", "a"),
        task("11:00:00.001", "TASK-0002", "b"),
        prog("11:00:00.002", "Webhook", "sent"),
        task("11:00:00.003", "TASK-0001", "c"),
    ]);
    assert_eq!(messages(&text, "TASK-0001"), ["a", "c"]);
    assert_eq!(messages(&text, "TASK-0002"), ["b"]);
    let s = index(&text, NAME).summary();
    let ids: Vec<_> = s.entries.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(ids, ["TASK-0001", "TASK-0002", "Webhook"]);
}

#[test]
fn accepts_any_uppercase_level() {
    let text = crlf(&[
        task_at("11:00:00.000", "TASK-0001", "x", "DEBUG", "s"),
        task_at("11:00:00.001", "TASK-0001", "y", "ERROR", "s"),
    ]);
    let levels: Vec<_> = lines_of(&text, EntryKind::Task, "TASK-0001").into_iter().map(|l| l.1).collect();
    assert_eq!(levels, ["DEBUG", "ERROR"]);
}

#[test]
fn keeps_every_site_of_a_task_in_first_seen_order() {
    let text = crlf(&[
        task_at("11:00:00.000", "TASK-0001", "a", "INFO", "shop-topps-com"),
        task_at("11:00:00.001", "TASK-0001", "b", "INFO", "www-usmint-gov"),
        task_at("11:00:00.002", "TASK-0001", "c", "INFO", "shop-topps-com"),
    ]);
    assert_eq!(entry(&index(&text, NAME).summary(), "TASK-0001").sites, ["shop-topps-com", "www-usmint-gov"]);
}

#[test]
fn reads_lf_no_final_newline_bom_and_empty_lines_alike() {
    let lines = [task("11:00:00.000", "TASK-0001", "a"), task("11:00:01.000", "TASK-0001", "b")];
    let want = lines_of(&crlf(&lines), EntryKind::Task, "TASK-0001");
    assert_eq!(want.len(), 2);
    for text in [
        format!("{}\n", lines.join("\n")),
        lines.join("\r\n"),
        format!("\u{feff}{}", crlf(&lines)),
        crlf(&[lines[0].clone(), String::new(), lines[1].clone(), String::new()]),
        format!("{}\r\n\r\n\n{}", lines[0], lines[1]),
    ] {
        assert_eq!(lines_of(&text, EntryKind::Task, "TASK-0001"), want, "{text:?}");
        assert_eq!(index(&text, NAME).summary().line_count, 2);
    }
    let empty = index("", NAME).summary();
    assert_eq!((empty.line_count, empty.entries.len(), empty.multi_day), (0, 0, false));
}

#[test]
fn keeps_non_ascii_text_and_separators_in_messages() {
    let line = task("11:00:00.000", "TASK-0001", "Größe → 10½ \"quoted\" | pipe > arrow | > again");
    assert_eq!(messages(&crlf(&[line]), "TASK-0001"), ["Größe → 10½ \"quoted\" | pipe > arrow | > again"]);
}

#[test]
fn takes_the_message_after_the_first_separator_with_or_without_a_space() {
    let text = crlf(&["[11:00:00.000][INFO]|[s][TASK-0001]| >no space".into(), "[11:00:00.001][INFO]|[s][TASK-0001]| >  two".into()]);
    assert_eq!(messages(&text, "TASK-0001"), ["no space", " two"]);
}

#[test]
fn attaches_unmatched_lines_to_the_line_before_with_its_time() {
    let text = crlf(&[
        task("11:00:00.000", "TASK-0001", "exception"),
        "java.lang.RuntimeException: boom".into(),
        "\tat x.y(Z.java:1)".into(),
        task("11:00:00.500", "TASK-0002", "ok"),
        "[not a time][INFO]|x| > y".into(),
    ]);
    assert_eq!(
        lines_of(&text, EntryKind::Task, "TASK-0001"),
        [
            (at(11, 0, 0, 0), "INFO".into(), "exception".into(), false),
            (at(11, 0, 0, 0), "".into(), "java.lang.RuntimeException: boom".into(), true),
            (at(11, 0, 0, 0), "".into(), "\tat x.y(Z.java:1)".into(), true),
        ]
    );
    assert_eq!(
        lines_of(&text, EntryKind::Task, "TASK-0002"),
        [
            (at(11, 0, 0, 500), "INFO".into(), "ok".into(), false),
            (at(11, 0, 0, 500), "".into(), "[not a time][INFO]|x| > y".into(), true),
        ]
    );
}

#[test]
fn rejects_near_misses_of_the_format() {
    for bad in [
        "[1:00:00.000][INFO]|s| > x",
        "[11:00:00.00][INFO]|s| > x",
        "[11:00:00.000][info]|s| > x",
        "[11:00:00.000][]|s| > x",
        "[11:00:00.000][INFO]s| > x",
        "[11:00:00.000][INFO]|s|no arrow",
        "[11:0a:00.000][INFO]|s| > x",
    ] {
        let text = crlf(&[task("10:00:00.000", "TASK-0001", "a"), bad.into()]);
        let l = lines_of(&text, EntryKind::Task, "TASK-0001");
        assert!(l[1].3, "{bad} should be a continuation");
        assert_eq!(l[1].2, bad);
    }
}

#[test]
fn task_sources_need_exactly_site_and_id_in_brackets() {
    assert_eq!(task_source(b"[s][TASK-1]"), Some((&b"s"[..], &b"TASK-1"[..])));
    assert_eq!(task_source(b"[][]"), Some((&b""[..], &b""[..])));
    assert_eq!(task_source(b"[a[b][c[d]"), Some((&b"a[b"[..], &b"c[d"[..])));
    assert_eq!(task_source(b"CsvUtil"), None);
    assert_eq!(task_source(b"[s]"), None);
    assert_eq!(task_source(b"[s] [t]"), None);
    assert_eq!(task_source(b"[s][t]x"), None);
    assert_eq!(task_source(b"[s][t]]"), None);
}

#[test]
fn puts_unmatched_lines_before_any_matched_line_in_a_start_of_file_entry() {
    let text = crlf(&["garbage".into(), task("11:00:00.000", "TASK-0001", "a")]);
    let s = index(&text, NAME).summary();
    let pre = entry(&s, PREAMBLE_ID);
    assert_eq!((pre.kind, pre.first_ms, pre.line_count), (EntryKind::Program, DEC10, 1));
    assert_eq!(lines_of(&text, EntryKind::Program, PREAMBLE_ID), [(DEC10, "".into(), "garbage".into(), true)]);
}

#[test]
fn adds_a_day_each_time_the_clock_passes_midnight() {
    let text = crlf(&[
        task("23:59:59.985", "TASK-0001", "a"),
        task("00:00:00.016", "TASK-0001", "b"),
        task("08:32:12.726", "TASK-0001", "c"),
        task("23:59:59.000", "TASK-0001", "d"),
        task("00:00:01.000", "TASK-0001", "e"),
    ]);
    let name = "app-2026-12-10_23-44-52.log";
    let ms: Vec<_> = all_lines(&text, name, EntryKind::Task, "TASK-0001").into_iter().map(|l| l.ms).collect();
    assert_eq!(
        ms,
        [at(23, 59, 59, 985), at(0, 0, 0, 16) + DAY_MS, at(8, 32, 12, 726) + DAY_MS, at(23, 59, 59, 0) + DAY_MS, at(0, 0, 1, 0) + 2 * DAY_MS]
    );
    assert!(index(&text, name).summary().multi_day);
}

#[test]
fn multi_day_only_past_midnight_and_with_a_dated_name() {
    let same_day = crlf(&[task("10:00:00.000", "TASK-0001", "a"), task("23:59:59.999", "TASK-0001", "b")]);
    assert!(!index(&same_day, NAME).summary().multi_day);
    let past = crlf(&[task("23:59:59.985", "TASK-0001", "a"), prog("00:00:00.016", "Webhook", "b")]);
    assert!(index(&past, NAME).summary().multi_day);
    assert!(!index(&past, "app.log").summary().multi_day);
}

#[test]
fn sorts_slightly_earlier_lines_into_place_keeping_ties_in_file_order() {
    let text = crlf(&[
        task("23:50:25.602", "TASK-0001", "a"),
        task("23:50:25.601", "TASK-0001", "b"),
        task("23:50:25.601", "TASK-0001", "c"),
    ]);
    assert_eq!(messages(&text, "TASK-0001"), ["b", "c", "a"]);
    let s = index(&text, NAME).summary();
    let e = entry(&s, "TASK-0001");
    assert_eq!((e.first_ms, e.last_ms), (at(23, 50, 25, 601), at(23, 50, 25, 602)));
    assert!(!index(&text, NAME).summary().multi_day);
}

#[test]
fn keeps_a_continuation_after_its_parent_when_sorting() {
    let text = crlf(&[task("10:00:00.002", "TASK-0001", "a"), task("10:00:00.001", "TASK-0001", "b"), "trace of b".into()]);
    assert_eq!(messages(&text, "TASK-0001"), ["b", "trace of b", "a"]);
}

#[test]
fn works_without_a_date_in_the_name() {
    let text = crlf(&[task("10:00:00.000", "TASK-0001", "a")]);
    let s = index(&text, "app.log").summary();
    assert_eq!(s.start_ms, None);
    assert_eq!(s.entries[0].first_ms, 10 * 3_600_000);
}

#[test]
fn keeps_a_task_and_a_program_source_with_the_same_name_apart() {
    let text = crlf(&[task("10:00:00.000", "X", "a"), prog("10:00:01.000", "X", "b")]);
    let kinds: Vec<_> = index(&text, NAME).summary().entries.iter().map(|e| (e.id.clone(), e.kind)).collect();
    assert_eq!(kinds, [("X".to_string(), EntryKind::Task), ("X".to_string(), EntryKind::Program)]);
    assert_eq!(lines_of(&text, EntryKind::Program, "X")[0].2, "b");
}

#[test]
fn reads_lines_from_the_file_exactly() {
    // Lines read back by offset are the exact bytes, whatever their length and spacing.
    let msg = |i: usize| format!("{i}:{}", "x".repeat(i % 300));
    let time = |i: usize| format!("10:{:02}:{:02}.{:03}", i / 60_000, (i / 1000) % 60, i % 1000);
    let lines: Vec<String> = (0..3000).map(|i| task(&time(i * 7), &format!("TASK-{:04}", i % 7), &msg(i))).collect();
    let text = crlf(&lines);
    for t in 0..7 {
        let want: Vec<String> = (0..3000).filter(|i| i % 7 == t).map(msg).collect();
        assert_eq!(messages(&text, &format!("TASK-{t:04}")), want);
    }
}

#[test]
fn unknown_entries_are_an_error() {
    let text = crlf(&[task("10:00:00.000", "TASK-0001", "a")]);
    let idx = index(&text, NAME);
    assert!(idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-9", None, None).is_err());
    assert!(idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Program, "TASK-0001", None, None).is_err());
}

// ---- timeline ----

fn groups(g: &[LineGroup]) -> Vec<(String, String, u32, u32, i64, i64)> {
    g.iter().map(|g| (g.message.clone(), g.level.clone(), g.start, g.count, g.first_ms, g.last_ms)).collect()
}

#[test]
fn timeline_is_oldest_first_with_back_to_back_repeats_as_one_group() {
    let w = |t: &str, m: &str| task_at(t, "TASK-0001", m, "WARN", "s");
    let text = crlf(&[
        w("10:00:01.000", "a"),
        w("10:00:02.000", "b"),
        w("10:00:03.000", "b"),
        w("10:00:04.000", "b"),
        w("10:00:05.000", "a"),
        task_at("10:00:06.000", "TASK-0001", "b", "INFO", "s"),
        w("10:00:07.000", "b"),
    ]);
    let s = |sec| at(10, 0, sec, 0);
    assert_eq!(
        groups(&timeline(&text, NAME, EntryKind::Task, "TASK-0001", None)),
        [
            ("a".into(), "WARN".into(), 0, 1, s(1), s(1)),
            ("b".into(), "WARN".into(), 1, 3, s(2), s(4)),
            ("a".into(), "WARN".into(), 4, 1, s(5), s(5)),
            ("b".into(), "INFO".into(), 5, 1, s(6), s(6)),
            ("b".into(), "WARN".into(), 6, 1, s(7), s(7)),
        ]
    );
    // Expanding the ×3 group gives its lines.
    let idx = index(&text, NAME);
    let l = idx.lines(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", None, None, 1, 3).unwrap();
    assert_eq!(l.iter().map(|l| l.ms).collect::<Vec<_>>(), [s(2), s(3), s(4)]);
}

#[test]
fn timeline_groups_cover_every_line_once() {
    let lines: Vec<String> = (0..50).map(|i| task(&format!("10:00:{i:02}.000"), "TASK-0001", if i % 7 < 4 { "x" } else { "y" })).collect();
    let text = crlf(&lines);
    let g = timeline(&text, NAME, EntryKind::Task, "TASK-0001", None);
    assert_eq!(g.iter().map(|g| g.count).sum::<u32>(), 50);
    let mut next = 0;
    for g in &g {
        assert_eq!(g.start, next);
        next += g.count;
    }
}

#[test]
fn timeline_with_a_search_has_only_matching_lines() {
    let text = crlf(&[
        task("10:00:01.000", "TASK-0001", "solving checkout h-captcha [1]"),
        task("10:00:02.000", "TASK-0001", "cart"),
        task("10:00:03.000", "TASK-0001", "Solving H-Captcha again"),
    ]);
    let g = timeline(&text, NAME, EntryKind::Task, "TASK-0001", Some("H-CAPTCHA"));
    assert_eq!(g.iter().map(|g| (g.message.as_str(), g.start)).collect::<Vec<_>>(), [("solving checkout h-captcha [1]", 0), ("Solving H-Captcha again", 1)]);
    let idx = index(&text, NAME);
    let re = matcher("h-captcha").unwrap();
    let l = idx.lines(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", None, Some(&re), 1, 1).unwrap();
    assert_eq!(l[0].message, "Solving H-Captcha again");
}

// ---- search ----

fn search(text: &str, q: &str) -> SearchResult {
    let idx = index(text, NAME);
    idx.search(|| Ok(Cursor::new(text.as_bytes())), &matcher(q).unwrap(), &|| false).unwrap()
}

#[test]
fn search_finds_plain_text_case_insensitively_anywhere_in_a_line() {
    let text = crlf(&[
        prog("10:00:00.000", "CsvUtil", "error in funko.csv"),
        task("10:00:01.000", "TASK-0001", "solving checkout h-captcha [1]"),
        task("10:00:02.000", "TASK-0001", "Solving H-Captcha again"),
        task("10:00:03.000", "TASK-0002", "cart"),
    ]);
    let r = search(&text, "h-captcha");
    assert_eq!(r.line_count, 2);
    assert_eq!(r.matches, [EntryMatches { id: "TASK-0001".into(), kind: EntryKind::Task, count: 2, sites: vec![SiteMatches { site: "us-supreme-com".into(), count: 2 }] }]);
    assert_eq!(search(&text, "task-0002").matches[0].id, "TASK-0002");
    assert_eq!(search(&text, "[ERROR]").matches[0].id, "CsvUtil");
    assert_eq!(search(&text, "10:00:0").line_count, 4);
    // Special characters are literal.
    assert_eq!(search(&text, "[1]").line_count, 1);
    assert_eq!(search(&text, "funko.csv").line_count, 1);
    assert_eq!(search(&text, "funko*").line_count, 0);
    // A line matching twice counts once.
    assert_eq!(search(&text, "a").matches.iter().find(|m| m.id == "TASK-0001").unwrap().count, 2);
}

#[test]
fn search_has_no_matcher_for_empty_text() {
    assert!(matcher("").is_none());
    assert!(matcher("   ").is_none());
    assert!(matcher(" cart ").unwrap().is_match(b"cart"));
}

#[test]
fn search_reads_across_chunks() {
    // More than one 8 MB chunk, with the match on the last line.
    let filler = task("10:00:00.000", "TASK-0001", &"y".repeat(1000));
    let mut lines = vec![filler; 9000];
    lines.push(task("10:00:01.000", "TASK-0002", "needle"));
    let text = crlf(&lines);
    assert!(text.len() > 8 << 20);
    let r = search(&text, "NEEDLE");
    assert_eq!(r.matches, [EntryMatches { id: "TASK-0002".into(), kind: EntryKind::Task, count: 1, sites: vec![SiteMatches { site: "us-supreme-com".into(), count: 1 }] }]);
    assert_eq!(search(&text, "yyy").line_count, 9000);
}

#[test]
fn search_stops_when_cancelled() {
    let text = crlf(&[task("10:00:00.000", "TASK-0001", "a")]);
    let idx = index(&text, NAME);
    let r = idx.search(|| Ok(Cursor::new(text.as_bytes())), &matcher("a").unwrap(), &|| true);
    assert_eq!(r.unwrap_err().kind(), io::ErrorKind::Interrupted);
}

// ---- cache ----

#[test]
fn cache_reads_again_when_the_file_changes() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join(NAME);
    std::fs::write(&path, crlf(&[task("10:00:00.000", "TASK-0001", "a")])).unwrap();
    let p = path.to_string_lossy().into_owned();
    let cache = LogCache::default();
    let a = cache.index(&p).unwrap();
    assert!(Arc::ptr_eq(&a, &cache.index(&p).unwrap()));
    std::fs::write(&path, crlf(&[task("10:00:00.000", "TASK-0001", "a"), task("10:00:01.000", "TASK-0002", "b")])).unwrap();
    let b = cache.index(&p).unwrap();
    assert_eq!(b.summary().entries.len(), 2);
    assert!(Arc::ptr_eq(&b, &cache.current(&p).unwrap()));
}

#[test]
fn cache_keeps_only_the_last_few_logs() {
    let dir = tempfile::TempDir::new().unwrap();
    let paths: Vec<String> = (0..4)
        .map(|i| {
            let p = dir.path().join(format!("app-2026-12-1{i}_10-00-00.log"));
            std::fs::write(&p, crlf(&[task("10:00:00.000", "TASK-0001", "a")])).unwrap();
            p.to_string_lossy().into_owned()
        })
        .collect();
    let cache = LogCache::default();
    for p in &paths {
        cache.index(p).unwrap();
    }
    assert_eq!(cache.open.lock().unwrap().len(), KEEP);
    assert!(cache.cached(&paths[0]).is_none());
    assert!(cache.cached(&paths[3]).is_some());
    // An evicted log is read again when needed.
    assert!(cache.current(&paths[0]).is_ok());
}

#[test]
fn search_generations() {
    let cache = LogCache::default();
    let a = cache.new_search();
    assert!(cache.is_current_search(a));
    let b = cache.new_search();
    assert!(!cache.is_current_search(a));
    assert!(cache.is_current_search(b));
}

#[test]
fn reading_never_writes() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join(NAME);
    let bytes = crlf(&[task("10:00:00.000", "TASK-0001", "a")]);
    std::fs::write(&path, &bytes).unwrap();
    let cache = LogCache::default();
    let idx = cache.index(&path.to_string_lossy()).unwrap();
    let mut f = File::open(&path).unwrap();
    idx.timeline(&mut f, EntryKind::Task, "TASK-0001", None, None).unwrap();
    idx.search(|| File::open(&path), &matcher("a").unwrap(), &|| false).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), bytes.as_bytes());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

// ---- the example logs ----

/// Every example log in examples/.jp (or LOGS_JP_DIR), when present.
fn example_logs() -> Vec<std::path::PathBuf> {
    let jp = std::env::var("LOGS_JP_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples/.jp"));
    crate::fsops::list_logs(&jp).map(|l| l.into_iter().map(|f| f.path.into()).collect()).unwrap_or_default()
}

/// Example logs bigger than this are skipped by example_logs_index_every_line_once.
const EXAMPLE_MAX_BYTES: u64 = 512 << 20;

#[test]
fn example_logs_index_every_line_once() {
    for path in example_logs() {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        // This test reads each file whole to check it; huge logs are for the big_log timing test.
        if std::fs::metadata(&path).unwrap().len() > EXAMPLE_MAX_BYTES {
            eprintln!("{name}: skipped (over 512 MB; see big_log)");
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        let non_empty = bytes.split(|&b| b == b'\n').filter(|l| !l.is_empty() && *l != b"\r").count() as u64;
        let t0 = std::time::Instant::now();
        let idx = LogIndex::open(&path).unwrap();
        let took = t0.elapsed();
        let s = idx.summary();
        assert_eq!(s.line_count, non_empty, "{name}");
        assert_eq!(s.entries.iter().map(|e| e.line_count as u64).sum::<u64>(), non_empty, "{name}");
        assert_eq!(s.multi_day, name == "app-2026-12-10_23-44-52.log", "{name}");
        let mut seen = vec![false; idx.line_start.len()];
        for e in &idx.entries {
            for w in e.lines.windows(2) {
                assert!(idx.line_ms[w[0] as usize] <= idx.line_ms[w[1] as usize], "{name} {}", e.id);
            }
            for &l in &e.lines {
                assert!(!seen[l as usize]);
                seen[l as usize] = true;
            }
        }
        // Every line read back by offset is the file's line, and none is a continuation in the samples.
        let mut f = File::open(&path).unwrap();
        for e in &idx.entries {
            let g = idx.timeline(&mut f, e.kind, &e.id, None, None).unwrap();
            assert_eq!(g.iter().map(|g| g.count).sum::<u32>() as usize, e.lines.len());
            assert!(g.iter().all(|g| !g.continuation), "{name} {}", e.id);
        }
        let t1 = std::time::Instant::now();
        let r = idx.search(|| File::open(&path), &matcher("cloudflare").unwrap(), &|| false).unwrap();
        let text = String::from_utf8_lossy(&bytes).to_lowercase();
        assert_eq!(r.line_count, text.lines().filter(|l| l.contains("cloudflare")).count() as u64, "{name}");
        eprintln!("{name}: {non_empty} lines, indexed in {took:?}, searched in {:?}", t1.elapsed());
    }
}

/// A timing check on a big log: BIG_LOG=<path> cargo test --release big_log -- --ignored --nocapture
#[test]
#[ignore]
fn big_log() {
    let path = std::path::PathBuf::from(std::env::var("BIG_LOG").expect("BIG_LOG"));
    let t0 = std::time::Instant::now();
    let idx = LogIndex::open(&path).unwrap();
    let indexed = t0.elapsed();
    let s = idx.summary();
    let index_bytes = idx.line_start.capacity() * 8
        + idx.line_len.capacity() * 4
        + idx.line_ms.capacity() * 8
        + idx.line_entry.capacity() * 4
        + idx.entries.iter().map(|e| e.lines.capacity() * 4).sum::<usize>();
    let mut f = File::open(&path).unwrap();
    let biggest = idx.entries.iter().max_by_key(|e| e.lines.len()).unwrap();
    let t1 = std::time::Instant::now();
    let g = idx.timeline(&mut f, biggest.kind, &biggest.id, None, None).unwrap();
    let timeline = t1.elapsed();
    let t2 = std::time::Instant::now();
    let r = idx.search(|| File::open(&path), &matcher("cloudflare").unwrap(), &|| false).unwrap();
    let searched = t2.elapsed();
    eprintln!(
        "{} MB, {} lines, {} entries: indexed in {indexed:?}, index {} MB; biggest entry {} ({} lines -> {} groups) in {timeline:?}; search ({} lines) in {searched:?}",
        std::fs::metadata(&path).unwrap().len() >> 20,
        s.line_count,
        s.entries.len(),
        index_bytes >> 20,
        biggest.id,
        biggest.lines.len(),
        g.len(),
        r.line_count
    );
}

/// Writes each example log's entries and timelines as JSON, to compare with another parser:
/// DUMP_DIR=<dir> cargo test dump_examples -- --ignored
#[test]
#[ignore]
fn dump_examples() {
    let dir = std::path::PathBuf::from(std::env::var("DUMP_DIR").expect("DUMP_DIR"));
    for path in example_logs() {
        let idx = LogIndex::open(&path).unwrap();
        let mut f = File::open(&path).unwrap();
        let s = idx.summary();
        let timelines: Vec<_> = s.entries.iter().map(|e| idx.timeline(&mut f, e.kind, &e.id, None, None).unwrap()).collect();
        let lines: Vec<_> = s.entries.iter().map(|e| idx.lines(&mut f, e.kind, &e.id, None, None, 0, u32::MAX).unwrap()).collect();
        let json = serde_json::json!({ "summary": s, "timelines": timelines, "lines": lines });
        std::fs::write(dir.join(format!("{}.json", path.file_name().unwrap().to_string_lossy())), json.to_string()).unwrap();
    }
}

#[test]
fn search_chunks_cover_every_line_once() {
    let lines: Vec<String> = (0..500).map(|i| task(&format!("10:00:00.{:03}", i % 1000), "TASK-0001", &"z".repeat(i % 90))).collect();
    let text = crlf(&lines);
    let idx = index(&text, NAME);
    for size in [1, 50, 333, 4096, 1 << 30] {
        let chunks = idx.chunks(size);
        let mut next = 0;
        for &(first, end) in &chunks {
            assert_eq!(first, next, "size {size}");
            assert!(end > first);
            next = end;
        }
        assert_eq!(next, 500, "size {size}");
    }
    assert_eq!(idx.chunks(1 << 30).len(), 1);
    assert!(index("", NAME).chunks(10).is_empty());
}

#[test]
fn search_counts_the_same_as_checking_each_line() {
    // Empty lines, mixed endings, a BOM, matches at the start and end of lines and next to line endings.
    let mut text = String::from("\u{feff}");
    for i in 0..4000 {
        let msg = match i % 9 {
            0 => "needle at the end needle".to_string(),
            1 => "Needle".to_string(),
            2 => format!("no match {i}"),
            3 => "nee dle".to_string(),
            4 => "xNEEDLEx and needle again".to_string(),
            _ => format!("filler {}", "n".repeat(i % 40)),
        };
        text += &task(&format!("10:{:02}:{:02}.000", (i / 60) % 60, i % 60), &format!("TASK-{:04}", i % 13), &msg);
        text += if i % 3 == 0 { "\r\n" } else { "\n" };
        if i % 17 == 0 {
            text += "\r\n\n";
        }
        if i % 101 == 0 {
            text += "needle in a continuation line\n";
        }
    }
    let idx = index(&text, NAME);
    for q in ["needle", "NEEDLE", "e\u{20}dle", "dle", "10:0", "]| > n", "task-0003", "zzz"] {
        let re = matcher(q).unwrap();
        let r = idx.search(|| Ok(Cursor::new(text.as_bytes())), &re, &|| false).unwrap();
        // The slow way: each line's bytes, read back, matched on their own.
        let mut want = vec![0u32; idx.entries.len()];
        let mut f = Cursor::new(text.as_bytes());
        for (e, n) in idx.entries.iter().zip(want.iter_mut()) {
            for b in idx.read_lines(&mut f, &e.lines).unwrap() {
                if re.is_match(&b) {
                    *n += 1;
                }
            }
        }
        let got: Vec<u32> = idx.entries.iter().map(|e| r.matches.iter().find(|m| m.id == e.id && m.kind == e.kind).map_or(0, |m| m.count)).collect();
        assert_eq!(got, want, "{q}");
        assert_eq!(r.line_count, want.iter().map(|&n| n as u64).sum::<u64>(), "{q}");
    }
}

// ---- one site of a task ID ----

/// TASK-0001 on two sites (a and b), with a stack trace after a line of each.
fn two_sites() -> String {
    crlf(&[
        task_at("10:00:01.000", "TASK-0001", "cart", "INFO", "a"),
        "  at trace-of-a".to_string(),
        task_at("10:00:02.000", "TASK-0001", "cart", "INFO", "b"),
        "  at trace-of-b".to_string(),
        task_at("10:00:03.000", "TASK-0001", "pay", "INFO", "a"),
        task_at("10:00:04.000", "TASK-0001", "pay", "INFO", "a"),
        task_at("10:00:05.000", "TASK-0002", "only b", "INFO", "b"),
        prog("10:00:06.000", "CsvUtil", "pay"),
    ])
}

fn site_lines(text: &str, site: &str) -> Vec<String> {
    let idx = index(text, NAME);
    let l = idx.lines(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", Some(site), None, 0, u32::MAX).unwrap();
    l.into_iter().map(|l| l.message).collect()
}

#[test]
fn a_site_limits_the_timeline_and_the_expanded_lines() {
    let text = two_sites();
    let idx = index(&text, NAME);
    let t = |site| idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", site, None).unwrap();
    // All: 6 lines, in time order.
    assert_eq!(t(None).iter().map(|g| g.count).sum::<u32>(), 6);
    // Site a: cart, its trace, then the ×2 "pay"; starts count within the site's lines.
    let a = t(Some("a"));
    assert_eq!(a.iter().map(|g| (g.message.as_str(), g.start, g.count)).collect::<Vec<_>>(), [("cart", 0, 1), ("  at trace-of-a", 1, 1), ("pay", 2, 2)]);
    assert_eq!(site_lines(&text, "a"), ["cart", "  at trace-of-a", "pay", "pay"]);
    let l = idx.lines(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", Some("a"), None, 2, 2).unwrap();
    assert_eq!(l.iter().map(|l| l.ms).collect::<Vec<_>>(), [at(10, 0, 3, 0), at(10, 0, 4, 0)]);
    // Site b: its own cart and its own trace (an unformatted line goes with the line before it).
    assert_eq!(site_lines(&text, "b"), ["cart", "  at trace-of-b"]);
    // A site the task never used, or one that isn't in the log: no lines.
    assert!(t(Some("c")).is_empty());
    // Program entries have no site.
    assert!(idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Program, "CsvUtil", Some("a"), None).unwrap().is_empty());
}

#[test]
fn a_site_and_a_search_together() {
    let text = two_sites();
    let idx = index(&text, NAME);
    let re = matcher("pay").unwrap();
    let g = idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", Some("b"), Some(&re)).unwrap();
    assert!(g.is_empty());
    let g = idx.timeline(&mut Cursor::new(text.as_bytes()), EntryKind::Task, "TASK-0001", Some("a"), Some(&re)).unwrap();
    assert_eq!(g.iter().map(|g| g.count).collect::<Vec<_>>(), [2]);
}

#[test]
fn search_counts_are_split_by_site() {
    let text = two_sites();
    let r = search(&text, "cart");
    // The traces don't contain "cart".
    assert_eq!(
        r.matches,
        [EntryMatches {
            id: "TASK-0001".into(),
            kind: EntryKind::Task,
            count: 2,
            sites: vec![SiteMatches { site: "a".into(), count: 1 }, SiteMatches { site: "b".into(), count: 1 }],
        }]
    );
    // A match in an unformatted line counts for the site of the line it's attached to.
    let r = search(&text, "trace-of-b");
    assert_eq!(r.matches[0].sites, [SiteMatches { site: "b".into(), count: 1 }]);
    // Program lines have no site split.
    let r = search(&text, "pay");
    let p = r.matches.iter().find(|m| m.id == "CsvUtil").unwrap();
    assert_eq!((p.count, p.sites.len()), (1, 0));
    let t = r.matches.iter().find(|m| m.id == "TASK-0001").unwrap();
    assert_eq!((t.count, t.sites.iter().map(|s| (s.site.as_str(), s.count)).collect::<Vec<_>>()), (2, vec![("a", 2)]));
}
