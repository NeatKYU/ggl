// 작은 선 아이콘. 글자 색을 따른다. 버튼에는 글 대신 이것을 쓰고, 뜻은 title(마우스를 올리면 보임)과 aria-label로 준다.
type Props = { size?: number };

function Svg({ size = 16, children }: Props & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const Branch = (p: Props) => (
  <Svg {...p}>
    <circle cx="6" cy="5" r="2" />
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="7" r="2" />
    <path d="M6 7v10M18 9c0 5-6 4-12 8" />
  </Svg>
);

/** 커밋 그래프: 세로줄 두 개와 갈라졌다 합치는 선 */
export const GitGraph = (p: Props) => (
  <Svg {...p}>
    <circle cx="6" cy="5.5" r="2.5" />
    <circle cx="6" cy="18.5" r="2.5" />
    <circle cx="18" cy="7.5" r="2.5" />
    <path d="M6 8v8M18 10c0 4.6-5.5 4.6-10.2 6.6" />
  </Svg>
);

export const Refresh = (p: Props) => (
  <Svg {...p}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />
  </Svg>
);

export const Check = (p: Props) => (
  <Svg {...p}>
    <path d="M5 12l5 5 9-10" />
  </Svg>
);

export const ArrowUp = (p: Props) => (
  <Svg {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);

export const ArrowDown = (p: Props) => (
  <Svg {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Svg>
);

export const Search = (p: Props) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </Svg>
);

/** 파일 내용 찾기 (⇧⌘F): 글 줄 + 돋보기 */
export const TextSearch = (p: Props) => (
  <Svg {...p}>
    <path d="M4 6h16M4 12h6M4 18h6" />
    <circle cx="16.5" cy="15.5" r="3.5" />
    <path d="M21 20l-2-2" />
  </Svg>
);

/** 에이전트 (AI): 큰 별과 작은 별 */
export const Sparkles = (p: Props) => (
  <Svg {...p}>
    <path d="M10 6.5c.7 3.9 3.6 6.8 7.5 7.5-3.9.7-6.8 3.6-7.5 7.5-.7-3.9-3.6-6.8-7.5-7.5 3.9-.7 6.8-3.6 7.5-7.5z" />
    <path d="M18.5 2.5c.3 1.6 1.4 2.7 3 3-1.6.3-2.7 1.4-3 3-.3-1.6-1.4-2.7-3-3 1.6-.3 2.7-1.4 3-3z" />
  </Svg>
);

/** 상태 그래프: 이어진 점 셋 */
export const Graph = (p: Props) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="2.5" />
    <circle cx="19" cy="5" r="2.5" />
    <circle cx="19" cy="19" r="2.5" />
    <path d="M7.3 11 16.7 6M7.3 13l9.4 5" />
  </Svg>
);

/** 더 보기 메뉴 (…) */
export const More = (p: Props) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="19" cy="12" r="1.4" fill="currentColor" />
  </Svg>
);

/** 종료 */
export const Power = (p: Props) => (
  <Svg {...p}>
    <path d="M12 3v8M6.3 6.8a8 8 0 1 0 11.4 0" />
  </Svg>
);

/** 일 장부: 줄 쳐진 장부 */
export const Ledger = (p: Props) => (
  <Svg {...p}>
    <rect x="5" y="3" width="14" height="18" rx="2" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </Svg>
);

export const Files = (p: Props) => (
  <Svg {...p}>
    <path d="M14 3H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M3 8v12a2 2 0 0 0 2 2h9" />
  </Svg>
);

export const FileIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </Svg>
);

/** 자물쇠 (비공개 저장소) */
export const Lock = (p: Props) => (
  <Svg {...p}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Svg>
);

export const Folder = (p: Props) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Svg>
);

/** 터미널 창 */
export const Terminal = (p: Props) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M7 9l3 3-3 3M13 15h4" />
  </Svg>
);

/** 퇴근시키기: 문 밖으로 나가는 화살표 */
export const LogOut = (p: Props) => (
  <Svg {...p}>
    <path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9" />
  </Svg>
);

/** 깨우기: 문 안으로 들어오는 화살표 */
export const LogIn = (p: Props) => (
  <Svg {...p}>
    <path d="M15 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" />
  </Svg>
);

export const Close = (p: Props) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

// 탭 오른쪽 클릭 메뉴 (2026-12-17 「너무 삭막한데 아이콘좀 넣어줘 직관적인걸로」): 작은 네모 = 오른쪽 클릭한 탭, 화살표 = 닫히는 쪽
/** 다른 탭 닫기: 이 탭을 두고 양쪽으로 */
export const CloseOthers = (p: Props) => (
  <Svg {...p}>
    <rect x="10" y="5" width="4" height="14" rx="1.2" />
    <path d="M7.5 12H2.5M5 9.5 2.5 12 5 14.5M16.5 12h5M19 9.5l2.5 2.5-2.5 2.5" />
  </Svg>
);

/** 왼쪽 탭 닫기 */
export const CloseLeft = (p: Props) => (
  <Svg {...p}>
    <rect x="16" y="5" width="4" height="14" rx="1.2" />
    <path d="M13 12H3.5M6.5 9 3.5 12l3 3" />
  </Svg>
);

/** 오른쪽 탭 닫기 */
export const CloseRight = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="5" width="4" height="14" rx="1.2" />
    <path d="M11 12h9.5M17.5 9l3 3-3 3" />
  </Svg>
);

/** 탭 고정: 압정 (머리 · 몸통 · 바늘) */
export const Pin = (p: Props) => (
  <Svg {...p}>
    <path d="M9 3.5h6M10.2 3.5v6.2L7 13.5h10l-3.2-3.8V3.5M12 13.5v7" />
  </Svg>
);

/** 복사: 겹친 종이 두 장 */
export const Copy = (p: Props) => (
  <Svg {...p}>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2.2" />
    <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
  </Svg>
);

/** 닫은 탭 다시 열기: 되돌아가는 화살표 */
export const Reopen = (p: Props) => (
  <Svg {...p}>
    <path d="M9 13.5L4.5 9 9 4.5" />
    <path d="M4.5 9H15a5 5 0 0 1 0 10h-3" />
  </Svg>
);

/** 전부 닫기: 겹친 탭에 × */
export const CloseAll = (p: Props) => (
  <Svg {...p}>
    <path d="M8 3.5h10.5a2 2 0 0 1 2 2V16" />
    <rect x="3.5" y="7.5" width="13" height="13" rx="2.2" />
    <path d="M7.5 11.5l5 5M12.5 11.5l-5 5" />
  </Svg>
);

export const ChevronLeft = (p: Props) => (
  <Svg {...p}>
    <path d="M15 6l-6 6 6 6" />
  </Svg>
);

export const ChevronRight = (p: Props) => (
  <Svg {...p}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);

export const ChevronDown = (p: Props) => (
  <Svg {...p}>
    <path d="M6 9l6 6 6-6" />
  </Svg>
);

/** 저장공간 (디스크) */
export const HardDrive = (p: Props) => (
  <Svg {...p}>
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M3 15.5 6.5 5.5A2 2 0 0 1 8.4 4h7.2a2 2 0 0 1 1.9 1.5L21 15.5" />
    <path d="M7 16.5h.01M11 16.5h.01" />
  </Svg>
);

/** 메모리 */
export const Chip = (p: Props) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </Svg>
);

export const PanelLeft = (p: Props) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M9 4v16" />
  </Svg>
);

/** 바뀐 부분 펼치기 */
export const Diff = (p: Props) => (
  <Svg {...p}>
    <path d="M12 3v18" />
    <path d="M5 8h4M7 6v4M15 16h4" />
    <rect x="3" y="3" width="18" height="18" rx="3" />
  </Svg>
);

/** 읽는 중: 도는 고리 (CSS로 돌린다. 움직임을 끄면 멈춘 채로) */
export const Spinner = ({ size = 16 }: Props) => (
  <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" opacity="0.22" />
    <path d="M21 12a9 9 0 0 0-9-9" />
  </svg>
);

/** 깃 태그 (가격표 모양) */
export const TagIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M3 4.5V11a1.5 1.5 0 0 0 .44 1.06l8.5 8.5a1.5 1.5 0 0 0 2.12 0l6.5-6.5a1.5 1.5 0 0 0 0-2.12l-8.5-8.5A1.5 1.5 0 0 0 11 3H4.5A1.5 1.5 0 0 0 3 4.5z" />
    <circle cx="7.75" cy="7.75" r="1.5" fill="currentColor" stroke="none" />
  </Svg>
);

/** 리모트 새로고침 (git fetch) */
export const CloudDown = (p: Props) => (
  <Svg {...p}>
    <path d="M7 17.5h-.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.6 8a4 4 0 0 1-.1 8" />
    <path d="M12 11v9M9 17l3 3 3-3" />
  </Svg>
);

/** 편집기 옆에 미리보기 (나란히) */
export const Columns = (p: Props) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M12 4v16M6.5 9h2.5M6.5 12.5h2.5M15 9h2.5M15 12.5h2.5" />
  </Svg>
);

/** 긴 줄 접기 */
export const Wrap = (p: Props) => (
  <Svg {...p}>
    <path d="M3 6h18M3 12h15a3 3 0 0 1 0 6h-4M3 18h6M16 16l-2 2 2 2" />
  </Svg>
);

export const Plus = (p: Props) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const Gear = (p: Props) => (
  <Svg {...p}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

/** 휴지통 (파일 트리 오른쪽 클릭 → 휴지통으로 옮기기) */
export const Trash = (p: Props) => (
  <Svg {...p}>
    <path d="M4 7h16M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
  </Svg>
);

export const Minus = (p: Props) => (
  <Svg {...p}>
    <path d="M5 12h14" />
  </Svg>
);

export const Palette = (p: Props) => (
  <Svg {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1.3 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.4 17 3 12 3z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="15" cy="7.5" r="1" />
  </Svg>
);

/** 읽기 (코드에서 가져옴) */
export const Eye = (p: Props) => (
  <Svg {...p}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

/** 그림 (그림으로 보기) */
export const Picture = (p: Props) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <circle cx="9" cy="10" r="1.8" />
    <path d="M21 16l-5-5-9 9" />
  </Svg>
);

/** 코드 (글로 보기) */
export const Code = (p: Props) => (
  <Svg {...p}>
    <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
  </Svg>
);

/** 고치기 */
export const Pencil = (p: Props) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
    <path d="M13.5 6.5l4 4" />
  </Svg>
);

export const Globe = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
  </Svg>
);

/** MCP 도구 */
export const Plug = (p: Props) => (
  <Svg {...p}>
    <path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5" />
  </Svg>
);

export const Sparkle = (p: Props) => (
  <Svg {...p}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" />
  </Svg>
);

export const Message = (p: Props) => (
  <Svg {...p}>
    <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
  </Svg>
);

export const Clock = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Svg>
);

/** 폰 (설정의 폰 연결) */
export const Phone = (p: Props) => (
  <Svg {...p}>
    <path d="M8 2.5h8A1.5 1.5 0 0 1 17.5 4v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM11 18.5h2" />
  </Svg>
);

/** 초기화 (되감는 화살표, 설정의 초기화) */
export const Reset = (p: Props) => (
  <Svg {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4.5H8" />
  </Svg>
);

/** 실험실 (플라스크, 설정의 실험실 묶음) */
export const Flask = (p: Props) => (
  <Svg {...p}>
    <path d="M9 3h6M10 3v6.2L4.8 18.1A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.9L14 9.2V3" />
    <path d="M7.2 15h9.6" />
  </Svg>
);

/** 멈추기 (채운 네모, 채팅 보기의 멈추기 단추) */
export const StopSquare = (p: Props) => (
  <Svg {...p}>
    <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />
  </Svg>
);

export const Keyboard = (p: Props) => (
  <Svg {...p}>
    <rect x="2" y="6" width="20" height="12" rx="2.5" />
    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
  </Svg>
);

// ── 뜻이 바로 보이게 고른 모양 (2026-12-02): 에이전트 = 로봇, 지도 = 접은 지도, 그래프 = 도표, 파일 찾기 = 문서 + 돋보기,
//    퇴근 = 수면 모자를 쓰고 자는 로봇 + zz (2026-12-10. 그 전에는 비상구 표지, 나가기 화살표, Zzz),
//    깨우기 = 자명종

export const Bot = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="8" width="16" height="12" rx="3" />
    <circle cx="12" cy="3.8" r="1.3" />
    <path d="M12 5.1V8M9.3 13v2M14.7 13v2M2 12.5v3M22 12.5v3" />
  </Svg>
);

/** 사무실 (텍스트 아트 평면도) */
export const Building = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 7.5h2M14 7.5h2M8 11.5h2M14 11.5h2M8 15.5h2M14 15.5h2M10.5 21v-2.5h3V21" />
  </Svg>
);

/** 퇴근: 수면 모자를 쓰고 자는 에이전트 로봇 + zz (종료는 ⏻ Power). 머리·귀는 왼쪽 아이콘 줄의 에이전트 로봇(`Bot`)과 같고,
 *  눈은 감은 곡선, 안테나 대신 고깔 모자(끝에 방울). 2026-12-10 「에이전트 아이콘 잠든 모습으로 시안 3개」(Zzz·달 안테나·수면 모자,
 *  캔버스 「Skein 퇴근 아이콘 시안 (잠든 로봇)」)에서 수면 모자에 「z 두개만 붙이자」. 그 전에는 비상구 표지였다 */
export const Leave = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="8" width="16" height="12" rx="3" />
    <path d="M2 12.5v3M22 12.5v3M7.8 14Q9.3 14.9 10.8 14M13.2 14Q14.7 14.9 16.2 14" />
    <path fill="currentColor" strokeWidth="1.2" d="M5.8 8.2C6.8 5 9.6 3 13 2.9c2.9-.1 5.4 1.2 6.5 3.5-1.6-.6-3.1 0-3.4 1.8Z" />
    <circle cx="20.4" cy="7.2" r="1.3" fill="currentColor" stroke="none" />
    <path strokeWidth="1.5" d="M1 5.2h2.2L1 7.4h2.2M3.8 1h3L3.8 4h3" />
  </Svg>
);

export const Alarm = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="13" r="7.5" />
    <path d="M12 9.5V13l2.5 2M5 3.5 2.5 6M19 3.5 21.5 6M6.5 19.5 5 21.5M17.5 19.5l1.5 2" />
  </Svg>
);

/** 알림 (설정 → 알림, 프로젝트 메뉴의 알림 켜기) */
export const Bell = (p: Props) => (
  <Svg {...p}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </Svg>
);

/** 알림 끔 (프로젝트 메뉴) */
export const BellOff = (p: Props) => (
  <Svg {...p}>
    <path d="M6 16V11a6 6 0 0 1 9.2-5.1M18 11v5l1.5 2h-15" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    <path d="M4 4l16 16" />
  </Svg>
);
