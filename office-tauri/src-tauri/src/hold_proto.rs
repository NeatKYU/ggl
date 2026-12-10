//! 홀더 규약 (판 1): 키퍼(`keep.rs`)와 자리마다 하나씩 뜨는 홀더(`src/bin/skein-hold.rs`)가 주고받는 틀.
//! 두 실행 파일이 이 파일을 같이 쓴다. 홀더는 며칠씩 사니까, 새 키퍼는 지금 살아 있는 홀더의 모든 판을 알아들어야 한다.
//! 그래서 틀을 바꾸지 말고 더하기만 한다: 모르는 틀은 건너뛰고, HELLO는 뒤에 칸을 덧붙인다.
//!
//! 소켓 하나가 자리 하나다 (`<키퍼 폴더>/holders/<자리 번호>.sock`). 틀은 키퍼 붙기와 같은 [종류 1B][길이 4B 큰 끝][내용].
//! 붙으면 홀더가 먼저 HELLO를 보낸다. 키퍼는 META(키퍼가 맡겨 두는 글)와 SUB(몇 번째 바이트부터 받을지)를 보내고,
//! 그 뒤로 홀더는 꼬리에서 그 위치부터, 이어서 새로 나오는 글자를 OUTPUT으로 흘린다. 붙는 쪽은 한 번에 하나:
//! 새로 붙으면 앞에 붙어 있던 연결은 끊는다 (새 키퍼가 이긴다).
#![allow(dead_code)]

use std::io::{Read, Write};

/// 규약 판. 홀더의 실행 파일 위치(`holders/bin/<판>-<해시>/`)에도 붙는다.
pub const PROTO: u32 = 1;

// 홀더 → 키퍼
/// 처음 한 번: 규약 판, 셸 번호, 크기, 꼬리 위치, 앞 프로세스 그룹, 끝났는지, 맡겨 둔 글, 홀더 빌드 (`Hello`)
pub const HELLO: u8 = 10;
/// [위치 u64][바이트]: 자리에서 나온 글자. 위치는 자리가 뜬 뒤 몇 번째 바이트인지
pub const OUTPUT: u8 = 11;
/// [i32]: 앞 프로세스 그룹이 바뀌었다 (`tcgetpgrp`)
pub const FRONT: u8 = 12;
/// [i32]: 셸이 끝났다 (종료 코드, 신호로 끝났으면 128 + 신호). 이걸 받으면 홀더도 끝난다.
pub const EXIT: u8 = 13;

// 키퍼 → 홀더
/// [위치 u64]: 그 위치부터 흘려 달라 (꼬리보다 앞이면 꼬리 처음부터)
pub const SUB: u8 = 20;
/// [바이트]: 자리에 넣는다 (사람이 친 것, 터미널 물음의 답)
pub const INPUT: u8 = 21;
/// [줄 u16][칸 u16]
pub const RESIZE: u8 = 22;
/// 자리를 닫는다: 앞 그룹과 셸에 HUP, 2초 뒤 남은 것에 TERM, 2초 더 뒤 KILL
pub const KILL: u8 = 23;
/// [바이트]: 키퍼가 맡겨 두는 글 (종류, 폴더, 실행 옵션 …). 홀더는 읽지 않고 HELLO에 그대로 돌려준다.
pub const META: u8 = 24;

/// 틀 하나의 가장 큰 길이
pub const MAX_FRAME: usize = 16 << 20;
/// OUTPUT 하나에 담는 가장 큰 바이트 수
pub const CHUNK: usize = 64 * 1024;

pub fn write_frame(w: &mut impl Write, kind: u8, data: &[u8]) -> std::io::Result<()> {
    let mut head = [0u8; 5];
    head[0] = kind;
    head[1..].copy_from_slice(&(data.len() as u32).to_be_bytes());
    let mut all = Vec::with_capacity(5 + data.len());
    all.extend_from_slice(&head);
    all.extend_from_slice(data);
    w.write_all(&all)?;
    w.flush()
}

pub fn read_frame(r: &mut impl Read) -> std::io::Result<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    r.read_exact(&mut head)?;
    let len = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if len > MAX_FRAME {
        return Err(std::io::Error::other("틀이 너무 커요"));
    }
    let mut data = vec![0u8; len];
    r.read_exact(&mut data)?;
    Ok((head[0], data))
}

/// 셸이 아직 돈다는 표시 (`Hello.exit`)
pub const RUNNING: i32 = i32::MIN;

#[derive(Debug, Clone, PartialEq)]
pub struct Hello {
    pub proto: u32,
    /// 자리의 셸 (새 세션의 우두머리)
    pub pid: i32,
    pub rows: u16,
    pub cols: u16,
    /// 꼬리의 처음 위치와 끝 위치 (끝 = 지금까지 나온 바이트 수)
    pub start: u64,
    pub end: u64,
    pub front: i32,
    /// `RUNNING`이 아니면 셸이 끝났다
    pub exit: i32,
    pub meta: Vec<u8>,
    /// 홀더 실행 파일의 위치 (어느 판이 도는지 알 수 있게)
    pub build: String,
}

impl Hello {
    pub fn encode(&self) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(&self.proto.to_be_bytes());
        b.extend_from_slice(&self.pid.to_be_bytes());
        b.extend_from_slice(&self.rows.to_be_bytes());
        b.extend_from_slice(&self.cols.to_be_bytes());
        b.extend_from_slice(&self.start.to_be_bytes());
        b.extend_from_slice(&self.end.to_be_bytes());
        b.extend_from_slice(&self.front.to_be_bytes());
        b.extend_from_slice(&self.exit.to_be_bytes());
        b.extend_from_slice(&(self.meta.len() as u32).to_be_bytes());
        b.extend_from_slice(&self.meta);
        b.extend_from_slice(&(self.build.len() as u32).to_be_bytes());
        b.extend_from_slice(self.build.as_bytes());
        b
    }

    /// 뒤에 덧붙은 칸(다음 판)은 건너뛴다
    pub fn decode(b: &[u8]) -> Option<Hello> {
        let mut r = Bytes(b);
        let proto = r.u32()?;
        let pid = r.u32()? as i32;
        let rows = r.u16()?;
        let cols = r.u16()?;
        let start = r.u64()?;
        let end = r.u64()?;
        let front = r.u32()? as i32;
        let exit = r.u32()? as i32;
        let n = r.u32()? as usize;
        let meta = r.take(n)?.to_vec();
        let n = r.u32()? as usize;
        let build = String::from_utf8_lossy(r.take(n)?).into_owned();
        Some(Hello { proto, pid, rows, cols, start, end, front, exit, meta, build })
    }
}

/// OUTPUT 내용: [위치 u64][바이트]
pub fn output(offset: u64, data: &[u8]) -> Vec<u8> {
    let mut b = Vec::with_capacity(8 + data.len());
    b.extend_from_slice(&offset.to_be_bytes());
    b.extend_from_slice(data);
    b
}

pub fn split_output(b: &[u8]) -> Option<(u64, &[u8])> {
    let (head, rest) = b.split_at_checked(8)?;
    Some((u64::from_be_bytes(head.try_into().ok()?), rest))
}

pub fn int(b: &[u8]) -> Option<i32> {
    Some(i32::from_be_bytes(b.get(..4)?.try_into().ok()?))
}

pub fn size(b: &[u8]) -> Option<(u16, u16)> {
    let b = b.get(..4)?;
    Some((u16::from_be_bytes([b[0], b[1]]), u16::from_be_bytes([b[2], b[3]])))
}

struct Bytes<'a>(&'a [u8]);

impl<'a> Bytes<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (head, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(head)
    }
    fn u16(&mut self) -> Option<u16> {
        Some(u16::from_be_bytes(self.take(2)?.try_into().ok()?))
    }
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_be_bytes(self.take(4)?.try_into().ok()?))
    }
    fn u64(&mut self) -> Option<u64> {
        Some(u64::from_be_bytes(self.take(8)?.try_into().ok()?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_goes_and_comes_back() {
        let h = Hello {
            proto: PROTO,
            pid: 4242,
            rows: 40,
            cols: 120,
            start: 10,
            end: 1 << 33,
            front: 4300,
            exit: RUNNING,
            meta: br#"{"kind":"claude"}"#.to_vec(),
            build: "1-abc".into(),
        };
        let mut b = h.encode();
        assert_eq!(Hello::decode(&b), Some(h.clone()));
        // 다음 판이 뒤에 칸을 덧붙여도 읽는다
        b.extend_from_slice(b"later");
        assert_eq!(Hello::decode(&b), Some(h));
        assert_eq!(Hello::decode(&b[..7]), None);
        let o = output(77, b"hi");
        assert_eq!(split_output(&o), Some((77, &b"hi"[..])));
    }
}
