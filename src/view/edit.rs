//! 아래쪽 패널의 파일 편집기와, 편집을 떠날 때 묻는 확인 창
//! 줄을 접지 않고 가로로 스크롤한다. 줄 번호 칸은 가로로 스크롤해도 왼쪽에 고정되고, HEAD와 달라진 줄을 표시한다.
//! 키는 VS Code를 따른다 (`run` 참고). ⌘S로 저장.

use std::sync::Arc;

use eframe::egui::text::{CCursor, CCursorRange, CharIndex};
use eframe::egui::util::undoer::{Settings, Undoer};
use eframe::egui::{
    self, Align, Align2, Color32, Event, FontId, Galley, Id, ImeEvent, Key, Layout, Margin, Modifiers, Rect,
    RichText, ScrollArea, Shape, Stroke, TextBuffer, TextEdit, pos2, vec2,
};
use eframe::epaint::text::LayoutJob;

use crate::app::{App, Leave};
use crate::edit::{Bar, Change, Editor, Mark, Sel, cmd};
use crate::style::{self, LABEL, Palette, SMALL, TITLE, icon, icon_button, icon_toggle};

/// 줄 번호 칸의 변경 표시 색 (VS Code와 같다)
const ADDED: Color32 = Color32::from_rgb(0x2e, 0xa0, 0x43);
const MODIFIED: Color32 = Color32::from_rgb(0x00, 0x78, 0xd4);
const DELETED: Color32 = Color32::from_rgb(0xf8, 0x51, 0x49);
/// 지금 고른 찾은 곳
const CURRENT_HIT: Color32 = Color32::from_rgba_premultiplied(0x99, 0x5f, 0x00, 0x66);
/// 검색에서 연 줄의 왼쪽 띠 (diff 보기와 같다)
const MARK_BAR: Color32 = Color32::from_rgb(0xff, 0xb3, 0x00);

pub fn editor_id(path: &str) -> Id {
    Id::new(("editor", path))
}

/// `locked`면 확인 창이 떠 있는 동안이라 입력을 받지 않는다 (Enter가 편집기로 새지 않게).
pub fn body(ui: &mut egui::Ui, ed: &mut Editor, pal: &Palette, locked: bool) {
    let id = editor_id(&ed.path);
    let ctx = ui.ctx().clone();
    let mut bar_focus = false;
    if ed.bar.is_some() {
        bar_focus = bar(ui, ed, pal, locked);
        let sep = ui.available_rect_before_wrap();
        ui.painter().hline(sep.x_range(), sep.top(), Stroke::new(1.0, pal.border));
    }

    // 지금 선택. 그사이 다른 곳에서 고친 내용(다시 읽기 등)은 먼저 기록해 둔다.
    let (mut state, fresh) = match TextEdit::load_state(&ctx, id) {
        Some(state) if !ed.fresh => (state, false),
        _ => {
            // TextEdit의 되돌리기는 쓰지 않는다 (편집기가 따로 기록한다). 글 사본을 쌓지 않게 줄여 둔다.
            let mut state = egui::text_edit::TextEditState::default();
            state.set_undoer(Undoer::with_settings(Settings { max_undos: 1, ..Default::default() }));
            ed.fresh = false;
            (state, true)
        }
    };
    // 편집기에 커서가 없을 때는 TextEdit이 선택을 접어 버리므로, 그동안은 편집기가 기억한 선택을 믿는다.
    let focused = ui.memory(|m| m.has_focus(id));
    if let Some(r) = state.cursor.char_range().filter(|_| focused && !fresh) {
        ed.sel = to_sel(&ed.text, r);
    }
    let sel = ed.sel;
    ed.record(sel, sel, false);
    let mut moved = fresh;
    if let Some(s) = ed.set_sel.take() {
        (ed.sel, moved) = (s, true);
    }
    if focused && !locked {
        if handle(ui, ed) {
            moved = true;
            ed.scroll_to.get_or_insert((ed.sel.head, false));
        }
    } else {
        ed.deferred.clear();
    }
    let focus_now = std::mem::take(&mut ed.focus) && !locked;
    if moved || focus_now {
        state.cursor.set_char_range(Some(to_range(&ed.text, ed.sel)));
        TextEdit::store_state(&ctx, id, state);
    }
    if focus_now {
        ui.memory_mut(|m| m.request_focus(id));
    }

    let mono = FontId::monospace(LABEL);
    let char_w = ui.ctx().fonts_mut(|f| f.glyph_width(&mono, '0'));
    let digits = ed.line_count().to_string().len().max(3);
    let num_right = 12.0 + digits as f32 * char_w;
    let gutter_w = num_right + 18.0;
    let height = ui.available_height();
    let color = pal.text;

    let mut editor_focus = false;
    // 커서를 따라가는 스크롤은 바로 옮긴다 (움직이는 중에 다음 요청이 오면 엉뚱한 곳으로 간다).
    let area = ScrollArea::both().id_salt(("edit", &ed.path)).auto_shrink([false, false]).animated(false);
    area.show(ui, |ui| {
        // 현재 줄·찾은 곳 칠하기는 글자 뒤에 깔아야 해서 자리를 먼저 잡아 둔다.
        let behind = ui.painter().add(Shape::Noop);
        let before = ed.sel;
        let out = ui
            .horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = 0.0;
                ui.add_space(gutter_w);
                // 줄을 접지 않는다 (줄 번호와 행이 어긋나지 않게).
                let mut layouter = |ui: &egui::Ui, text: &dyn TextBuffer, _wrap: f32| -> Arc<Galley> {
                    let job = LayoutJob::simple(text.as_str().to_owned(), mono.clone(), color, f32::INFINITY);
                    ui.ctx().fonts_mut(|f| f.layout_job(job))
                };
                TextEdit::multiline(&mut ed.text)
                    .id(id)
                    .code_editor()
                    .lock_focus(true)
                    .interactive(!locked)
                    .frame(egui::Frame::NONE)
                    .margin(Margin::ZERO)
                    .desired_width(f32::INFINITY)
                    .min_size(vec2(0.0, height))
                    .layouter(&mut layouter)
                    .show(ui)
            })
            .inner;

        // TextEdit이 고친 것(글자 입력, 한글 조합, 지우기)을 기록한다.
        // (Response::has_focus는 창이 앞에 있어야 true라서 egui의 포커스를 직접 본다)
        editor_focus = ui.memory(|m| m.has_focus(id));
        let after = out.cursor_range.filter(|_| editor_focus).map_or(ed.sel, |r| to_sel(&ed.text, r));
        if out.response.changed() {
            ed.record(before, after, true);
        } else if after != before {
            // 커서를 옮겼으면 자동으로 넣은 닫는 괄호는 더 건너뛰지 않는다.
            ed.closers.clear();
        }
        ed.sel = after;

        let galley = &out.galley;
        let origin = out.galley_pos - vec2(galley.rect.left(), 0.0);
        let clip = ui.clip_rect();
        let rows = &galley.rows;
        let first = rows.partition_point(|r| origin.y + r.max_y() < clip.top());
        let visible = first..rows.partition_point(|r| origin.y + r.min_y() <= clip.bottom());
        let row_rect = |i: usize| {
            let r = rows.get(i).or(rows.last()).map_or(Rect::NOTHING, |r| r.rect());
            Rect::from_x_y_ranges(clip.x_range(), (origin.y + r.top())..=(origin.y + r.bottom()))
        };
        let cursor_row = out.cursor_range.map(|r| galley.layout_from_cursor(r.primary).row);
        let line_bg = if pal.bg.r() < 128 { Color32::from_white_alpha(10) } else { Color32::from_black_alpha(10) };

        // 글자 뒤: 현재 줄, 검색에서 연 줄, 찾은 곳
        let mut shapes = Vec::new();
        if let Some(row) = cursor_row.filter(|_| editor_focus && ed.sel.is_empty()) {
            shapes.push(Shape::rect_filled(row_rect(row), 0.0, line_bg));
        }
        let mark = ed.mark.filter(|&(_, v)| v == ed.version).map(|(line, _)| line);
        if let Some(line) = mark {
            shapes.push(Shape::rect_filled(row_rect(line), 0.0, pal.found));
        }
        let current = ed.sel;
        if !editor_focus && !current.is_empty() {
            // 커서가 막대에 가 있는 동안에도 고른 곳을 흐리게 보여준다.
            let fill = ui.visuals().selection.bg_fill.gamma_multiply(0.6);
            let text = &ed.text;
            let (s, e) = (current.start(), current.end());
            let mut line = text.as_bytes()[..s].iter().filter(|&&b| b == b'\n').count();
            let (mut pos, mut ls) = (s, cmd::line_start(text, s));
            while line < visible.end {
                let le = cmd::line_end(text, pos);
                if let Some(row) = rows.get(line).filter(|_| line >= visible.start) {
                    let x = |b: usize| origin.x + row.pos.x + row.x_offset(CharIndex(text[ls..b].chars().count()));
                    let right = x(e.min(le)) + if e > le { char_w } else { 0.0 };
                    let r = Rect::from_x_y_ranges(x(pos)..=right, row_rect(line).y_range());
                    shapes.push(Shape::rect_filled(r, 0.0, fill));
                }
                if e <= le {
                    break;
                }
                (pos, ls, line) = (le + 1, le + 1, line + 1);
            }
        }
        if let Some((hits, text)) = ed.find_view() {
            let mut line = 0;
            let (mut pos, mut line_start) = (0, 0);
            for h in hits {
                for (i, b) in text.as_bytes()[pos..h.start].iter().enumerate() {
                    if *b == b'\n' {
                        (line, line_start) = (line + 1, pos + i + 1);
                    }
                }
                pos = h.start;
                if line < visible.start {
                    continue;
                }
                if line >= visible.end {
                    break;
                }
                let Some(row) = rows.get(line) else { break };
                let col = text[line_start..h.start].chars().count();
                let len = text[h.clone()].chars().count();
                let x = |c: usize| origin.x + row.pos.x + row.x_offset(CharIndex(c));
                let r = Rect::from_x_y_ranges(x(col)..=x(col + len), row_rect(line).y_range());
                let on = h.start == current.start() && h.end == current.end();
                shapes.push(Shape::rect_filled(r, 2.0, if on { CURRENT_HIT } else { pal.found }));
            }
        }
        ui.painter().set(behind, Shape::Vec(shapes));

        // 줄 번호 칸 (가로로 스크롤해도 왼쪽에 고정)
        let p = ui.painter();
        let gutter = Rect::from_x_y_ranges(clip.left()..=clip.left() + gutter_w, clip.y_range());
        p.rect_filled(gutter, 0.0, pal.bg);
        let bar_x = gutter.left() + num_right + 7.0;
        let marks = ed.marks();
        for i in visible.clone() {
            let r = row_rect(i);
            let now = cursor_row == Some(i) && editor_focus;
            let num_color = if now { pal.text } else { pal.weak };
            p.text(pos2(gutter.left() + num_right, r.center().y), Align2::RIGHT_CENTER, i + 1, mono.clone(), num_color);
            if let Some(Some(m)) = marks.lines.get(i) {
                let c = if *m == Mark::Added { ADDED } else { MODIFIED };
                p.rect_filled(Rect::from_x_y_ranges(bar_x..=bar_x + 3.0, r.y_range()), 0.0, c);
            }
            if mark == Some(i) {
                p.rect_filled(Rect::from_x_y_ranges(gutter.left()..=gutter.left() + 3.0, r.y_range()), 0.0, MARK_BAR);
            }
        }
        for &d in &marks.deleted {
            // 지운 자리: 줄 사이에 빨간 삼각형
            let y = if d < rows.len() { row_rect(d).top() } else { row_rect(rows.len().saturating_sub(1)).bottom() };
            if (clip.top() - 6.0..=clip.bottom() + 6.0).contains(&y) {
                let pts = vec![pos2(bar_x, y - 4.0), pos2(bar_x + 5.0, y), pos2(bar_x, y + 4.0)];
                p.add(Shape::convex_polygon(pts, DELETED, Stroke::NONE));
            }
        }

        // 커서나 찾은 곳이 보이게 (줄 번호 칸에 가리지 않게 왼쪽을 넉넉히)
        if let Some((pos, center)) = ed.scroll_to.take() {
            let c = CCursor::new(char_index(&ed.text, pos));
            let r = galley.pos_from_cursor(c).translate(origin.to_vec2());
            let row_h = r.height().max(1.0);
            let min = pos2(r.left() - gutter_w - 8.0, r.top() - row_h * 2.0);
            let r = Rect::from_min_max(min, pos2(r.right() + 16.0, r.bottom() + row_h * 2.0));
            ui.scroll_to_rect(r, center.then_some(Align::Center));
        }
    });
    ed.had_focus = editor_focus || bar_focus;
}

/// VS Code처럼 동작하는 키를 처리한다. 처리한 입력은 지워서 TextEdit이 받지 않게 한다.
/// TextEdit이 처리할 입력 뒤에 온 것은 순서가 섞이지 않게 다음 프레임으로 미룬다 (한글 조합을 끝낸 직후의 Enter 등).
/// 선택이나 글을 바꿨으면 true.
fn handle(ui: &egui::Ui, ed: &mut Editor) -> bool {
    let mut events = std::mem::take(&mut ed.deferred);
    ui.input_mut(|i| events.append(&mut i.events));
    let mut keep = Vec::with_capacity(events.len());
    let (mut blocked, mut deferring, mut changed) = (false, false, false);
    for ev in events {
        let acts = acts_on_text(&ev);
        if deferring && acts {
            ed.deferred.push(ev);
            continue;
        }
        if acts && !ed.composing && wanted(&ev) {
            if blocked {
                deferring = true;
                ed.deferred.push(ev);
                continue;
            }
            if run(ui, ed, &ev) {
                changed = true;
                continue;
            }
        }
        if let Event::Ime(ime) = &ev {
            ed.composing = matches!(ime, ImeEvent::Preedit { text, .. } if !text.is_empty());
        }
        blocked |= acts;
        keep.push(ev);
    }
    ui.input_mut(|i| i.events = keep);
    if !ed.deferred.is_empty() {
        ui.ctx().request_repaint();
    }
    changed
}

/// 글이나 커서를 바꿀 수 있는 입력 (순서가 중요하다)
fn acts_on_text(ev: &Event) -> bool {
    matches!(
        ev,
        Event::Text(_) | Event::Paste(_) | Event::Copy | Event::Cut | Event::Ime(_) | Event::Key { pressed: true, .. }
    )
}

/// `run`이 처리할 수도 있는 입력
fn wanted(ev: &Event) -> bool {
    match ev {
        Event::Copy | Event::Cut | Event::Paste(_) => true,
        Event::Text(t) | Event::Ime(ImeEvent::Commit(t)) => {
            let mut chars = t.chars();
            matches!((chars.next(), chars.next()), (Some('(' | '[' | '{' | ')' | ']' | '}' | '"' | '\'' | '`'), None))
        }
        Event::Key { key, modifiers: m, .. } => {
            matches!(key, Key::Tab | Key::Enter | Key::Backspace | Key::Home)
                || (m.command
                    && matches!(
                        key,
                        Key::Slash | Key::OpenBracket | Key::CloseBracket | Key::K | Key::L | Key::Z | Key::Y | Key::ArrowLeft
                    ))
                || (m.alt && matches!(key, Key::ArrowUp | Key::ArrowDown))
        }
        _ => false,
    }
}

/// 입력 하나를 처리한다. 처리했으면(아무것도 안 바뀌었어도 TextEdit에 넘기지 않을 것이면) true.
fn run(ui: &egui::Ui, ed: &mut Editor, ev: &Event) -> bool {
    let (text, sel, unit, lang) = (ed.text.as_str(), ed.sel, ed.indent, ed.lang);
    let change = match ev {
        Event::Text(t) | Event::Ime(ImeEvent::Commit(t)) => return typed(ed, t),
        Event::Copy | Event::Cut => {
            // 고른 게 없으면 줄 전체를 복사한다 (붙여넣으면 줄 위에 들어간다).
            let whole = sel.is_empty();
            let clip = if whole { cmd::whole_line(text, sel) } else { text[sel.start()..sel.end()].to_string() };
            ui.ctx().copy_text(clip.clone());
            ed.line_clip = whole.then_some(clip);
            if matches!(ev, Event::Copy) {
                return true;
            }
            if whole {
                cmd::delete_lines(text, sel)
            } else {
                Change { range: sel.start()..sel.end(), text: String::new(), sel: Sel::at(sel.start()) }
            }
        }
        Event::Paste(s) => {
            let s = s.replace("\r\n", "\n");
            if sel.is_empty() && ed.line_clip.as_deref() == Some(s.as_str()) {
                cmd::paste_line(text, sel, &s)
            } else {
                Change { range: sel.start()..sel.end(), sel: Sel::at(sel.start() + s.len()), text: s }
            }
        }
        Event::Key { key, modifiers: m, .. } => {
            let up = *key == Key::ArrowUp;
            let change = match key {
                // ⌃Tab 등은 탭 글자를 넣지 않고 무시한다.
                Key::Tab if m.command || m.alt || m.ctrl => None,
                Key::Tab if m.shift => cmd::outdent(text, sel, unit),
                Key::Tab => Some(cmd::tab(text, sel, unit)),
                Key::Enter if m.command && m.shift => Some(cmd::line_above(text, sel)),
                Key::Enter if m.command => Some(cmd::line_below(text, sel, unit, &lang)),
                Key::Enter if !m.alt && !m.ctrl => Some(cmd::newline(text, sel, unit, &lang)),
                Key::CloseBracket if m.command && !m.shift => Some(cmd::indent(text, sel, unit)),
                Key::OpenBracket if m.command && !m.shift => cmd::outdent(text, sel, unit),
                Key::Slash if m.command => lang.comment.and_then(|c| cmd::toggle_comment(text, sel, c)),
                Key::ArrowUp | Key::ArrowDown if m.alt && !m.command && !m.ctrl => {
                    if m.shift { Some(cmd::copy_lines(text, sel, up)) } else { cmd::move_lines(text, sel, up) }
                }
                Key::K if m.command && m.shift => Some(cmd::delete_lines(text, sel)),
                Key::L if m.command && !m.shift => Some(cmd::select(cmd::select_line(text, sel))),
                Key::Home if !m.command && !m.ctrl && !m.alt => Some(cmd::select(cmd::home(text, sel, m.shift))),
                Key::ArrowLeft if m.mac_cmd && !m.alt && !m.ctrl => Some(cmd::select(cmd::home(text, sel, m.shift))),
                Key::Backspace if m.is_none() => {
                    let pending = ed.closers.contains(&(text.len() - sel.head));
                    let pair = cmd::backspace_pair(text, sel).filter(|_| pending);
                    let Some(change) = pair.or_else(|| cmd::backspace_indent(text, sel, unit)) else { return false };
                    ed.apply(change, true);
                    return true;
                }
                Key::Z | Key::Y if m.command => {
                    if *key == Key::Z && !m.shift { ed.undo() } else { ed.redo() };
                    return true;
                }
                _ => return false,
            };
            match change {
                Some(change) => change,
                None => return true,
            }
        }
        _ => return false,
    };
    ed.apply(change, false);
    ed.closers.clear();
    true
}

/// 괄호·따옴표를 쳤을 때. 처리했으면 true.
fn typed(ed: &mut Editor, t: &str) -> bool {
    let Some(c) = t.chars().next() else { return false };
    let sel = ed.sel;
    let from_end = ed.text.len() - sel.head;
    // 자동으로 넣은 닫는 괄호를 치면 새로 넣지 않고 넘어간다.
    if sel.is_empty() && ed.text[sel.head..].starts_with(c) && ed.closers.contains(&from_end) {
        ed.closers.retain(|&d| d != from_end);
        ed.step_over(Sel::at(sel.head + c.len_utf8()));
        return true;
    }
    if let Some(change) = cmd::open_pair(&ed.text, sel, c, &ed.lang) {
        let after = ed.apply(change, true);
        if sel.is_empty() {
            ed.closers.push(ed.text.len() - after.head);
        }
        return true;
    }
    if let Some(change) = cmd::close_bracket(&ed.text, sel, c) {
        ed.apply(change, true);
        return true;
    }
    false
}

/// 찾기·바꾸기·줄 이동 막대. 막대의 입력칸에 커서가 있으면 true.
fn bar(ui: &mut egui::Ui, ed: &mut Editor, pal: &Palette, locked: bool) -> bool {
    enum Act {
        Next(bool),
        Changed,
        ReplaceOne,
        ReplaceAll,
        Goto(usize),
        Close,
    }
    let id = editor_id(&ed.path);
    let (find_id, replace_id, goto_id) = (id.with("find"), id.with("replace"), id.with("goto"));
    let [in_find, in_replace, in_goto] = [find_id, replace_id, goto_id].map(|w| ui.memory(|m| m.has_focus(w)));
    // 입력칸에서 Enter: 다음, ⇧Enter: 이전 (입력칸이 Enter로 커서를 놓지 않게 먼저 가져간다)
    let (shift_enter, enter) = if in_find || in_replace || in_goto {
        ui.input_mut(|i| (i.consume_key(Modifiers::SHIFT, Key::Enter), i.consume_key(Modifiers::NONE, Key::Enter)))
    } else {
        (false, false)
    };
    let lines = ed.line_count();
    let count = ed.hits().len();
    let index = ed.hit_index();
    let mut act = None;
    egui::Frame::new().inner_margin(Margin::symmetric(12, 6)).show(ui, |ui| match ed.bar.as_mut() {
        Some(Bar::Find(f)) => {
            ui.horizontal(|ui| {
                let r = ui.add(
                    TextEdit::singleline(&mut f.query)
                        .id(find_id)
                        .hint_text("찾기")
                        .desired_width(220.0)
                        .return_key(None)
                        .interactive(!locked),
                );
                if std::mem::take(&mut f.focus) {
                    select_all(ui.ctx(), find_id, &f.query);
                    r.request_focus();
                }
                if r.changed() {
                    act = Some(Act::Changed);
                }
                if ui.add(icon_toggle(f.case, icon::CASE)).on_hover_text("대소문자 구분").clicked() {
                    f.case = !f.case;
                    act = Some(Act::Changed);
                }
                let label = match (count, index) {
                    (0, _) if f.query.is_empty() => String::new(),
                    (0, _) => "결과 없음".to_string(),
                    (n, Some(i)) => format!("{}/{n}", i + 1),
                    (n, None) => format!("{n}개"),
                };
                let warn = count == 0 && !f.query.is_empty();
                ui.label(RichText::new(label).small().color(if warn { pal.deleted } else { pal.weak }));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui.add(icon_button(icon::CLOSE)).on_hover_text("닫기 (Esc)").clicked() {
                        act = Some(Act::Close);
                    }
                    let tip = if f.replacing { "바꾸기 닫기" } else { "바꾸기 (⌥⌘F)" };
                    if ui.add(icon_toggle(f.replacing, "⇄")).on_hover_text(tip).clicked() {
                        f.replacing = !f.replacing;
                    }
                    if ui.add_enabled(count > 0, icon_button("↓")).on_hover_text("다음 (Enter, ⌘G)").clicked() {
                        act = Some(Act::Next(true));
                    }
                    if ui.add_enabled(count > 0, icon_button("↑")).on_hover_text("이전 (⇧Enter, ⌘⇧G)").clicked() {
                        act = Some(Act::Next(false));
                    }
                });
            });
            if f.replacing {
                ui.horizontal(|ui| {
                    ui.add(
                        TextEdit::singleline(&mut f.replace)
                            .id(replace_id)
                            .hint_text("바꿀 말")
                            .desired_width(220.0)
                            .return_key(None)
                            .interactive(!locked),
                    );
                    if ui.add_enabled(count > 0, egui::Button::new("바꾸기")).on_hover_text("Enter").clicked() {
                        act = Some(Act::ReplaceOne);
                    }
                    if ui.add_enabled(count > 0, egui::Button::new("모두 바꾸기")).clicked() {
                        act = Some(Act::ReplaceAll);
                    }
                });
            }
            if in_replace && enter {
                act = Some(Act::ReplaceOne);
            } else if enter || shift_enter {
                act = Some(Act::Next(!shift_enter));
            }
        }
        Some(Bar::Goto { input, focus }) => {
            ui.horizontal(|ui| {
                ui.label(RichText::new("줄 번호로 이동").color(pal.text));
                let r = ui.add(
                    TextEdit::singleline(input)
                        .id(goto_id)
                        .hint_text(format!("1–{lines}"))
                        .desired_width(120.0)
                        .return_key(None)
                        .interactive(!locked),
                );
                if std::mem::take(focus) {
                    r.request_focus();
                }
                ui.label(RichText::new("Enter로 이동, Esc로 닫기").size(SMALL).color(pal.weak));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui.add(icon_button(icon::CLOSE)).on_hover_text("닫기 (Esc)").clicked() {
                        act = Some(Act::Close);
                    }
                });
                if enter {
                    act = Some(match input.trim().parse::<usize>() {
                        Ok(n) if n > 0 => Act::Goto(n),
                        _ => Act::Close,
                    });
                }
            });
        }
        None => {}
    });
    let focused = [find_id, replace_id, goto_id].iter().any(|&w| ui.memory(|m| m.has_focus(w)));
    match act {
        Some(Act::Next(forward)) => ed.find_next(forward),
        Some(Act::Changed) => ed.find_from_origin(),
        Some(Act::ReplaceOne) => ed.replace_one(),
        Some(Act::ReplaceAll) => {
            ed.replace_all();
        }
        Some(Act::Goto(n)) => {
            ed.goto_line(n);
            ed.bar = None;
        }
        Some(Act::Close) => {
            ed.bar = None;
            ed.focus = true;
        }
        None => {}
    }
    focused
}

/// 한 줄 입력칸의 글을 모두 고른다 (찾기를 다시 열면 바로 새로 칠 수 있게).
fn select_all(ctx: &egui::Context, id: Id, text: &str) {
    let mut state = TextEdit::load_state(ctx, id).unwrap_or_default();
    let n = text.chars().count();
    state.cursor.set_char_range(Some(CCursorRange::two(CCursor::new(0), CCursor::new(n))));
    TextEdit::store_state(ctx, id, state);
}

/// 바이트 위치 → 글자 번호
fn char_index(text: &str, byte: usize) -> usize {
    text[..byte.min(text.len())].chars().count()
}

/// 글자 번호 → 바이트 위치
fn byte_index(text: &str, ci: usize) -> usize {
    text.char_indices().nth(ci).map_or(text.len(), |(b, _)| b)
}

fn to_sel(text: &str, r: CCursorRange) -> Sel {
    Sel { anchor: byte_index(text, r.secondary.index.0), head: byte_index(text, r.primary.index.0) }
}

fn to_range(text: &str, sel: Sel) -> CCursorRange {
    let c = |b: usize| CCursor::new(char_index(text, b));
    CCursorRange { primary: c(sel.head), secondary: c(sel.anchor), h_pos: None }
}

/// 머리에 보여줄 커서 위치: (줄, 열), 1부터
pub fn position(ed: &Editor) -> (usize, usize) {
    let head = ed.sel.head.min(ed.text.len());
    let start = cmd::line_start(&ed.text, head);
    let line = ed.text.as_bytes()[..start].iter().filter(|&&b| b == b'\n').count();
    (line + 1, ed.text[start..head].chars().count() + 1)
}

/// 저장 안 한 편집을 두고 떠나려 할 때, 그리고 다른 곳에서 바뀐 파일을 덮어쓰려 할 때 묻는다.
pub fn dialogs(app: &mut App, ctx: &egui::Context) {
    let name = app.editor.as_ref().map(|e| e.path.rsplit('/').next().unwrap_or(&e.path).to_string());
    let Some(name) = name else {
        app.leaving = None;
        return;
    };

    if app.leaving.is_some() {
        let quit = matches!(app.leaving, Some(Leave::Quit));
        let (title, body) = ("저장하지 않은 변경이 있어요", format!("{name}에 고친 내용을 저장할까요?"));
        let (choice, close) = ask(ctx, "leave", title, &body, &["저장", if quit { "저장 안 하고 끄기" } else { "저장 안 함" }, "취소"]);
        match choice.or(close.then_some(2)) {
            Some(0) => {
                // 저장에 실패하면(다른 곳에서 바뀌었으면) 머무르고 그 확인 창을 띄운다.
                let to = app.leaving.take();
                if let (true, Some(to)) = (app.save_edit(false), to) {
                    app.go(to);
                }
            }
            Some(1) => {
                if let Some(to) = app.leaving.take() {
                    app.go(to);
                }
            }
            Some(_) => app.leaving = None,
            None => {}
        }
        return;
    }

    if app.editor.as_ref().is_some_and(|e| e.conflict) {
        let body = format!("{name}을(를) 편집하는 동안 다른 곳에서 파일이 바뀌었어요.\n저장하면 그 변경을 덮어써요.");
        let (choice, close) = ask(ctx, "overwrite", "파일이 바뀌었어요", &body, &["덮어쓰기", "취소"]);
        match choice.or(close.then_some(1)) {
            Some(0) => {
                app.save_edit(true);
            }
            Some(_) => {
                if let Some(e) = app.editor.as_mut() {
                    e.conflict = false;
                }
            }
            None => {}
        }
    }
}

/// 버튼을 오른쪽부터 늘어놓은 확인 창. 누른 버튼 번호와, Esc·바깥 클릭으로 닫혔는지를 돌려준다.
/// Enter는 첫 번째 버튼이다.
fn ask(ctx: &egui::Context, id: &str, title: &str, body: &str, buttons: &[&str]) -> (Option<usize>, bool) {
    let modal = egui::Modal::new(Id::new(("ask", id))).show(ctx, |ui| {
        let pal = Palette::of(ui);
        ui.set_width(380.0);
        ui.label(RichText::new(title).font(style::bold(TITLE)).color(pal.text));
        ui.add_space(4.0);
        ui.label(RichText::new(body).color(pal.text));
        ui.add_space(12.0);
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            buttons.iter().position(|b| ui.button(*b).clicked())
        })
        .inner
    });
    let enter = ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Enter));
    let choice = modal.inner.or(enter.then_some(0));
    (choice, choice.is_none() && modal.should_close())
}
