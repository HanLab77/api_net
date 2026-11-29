// Lucide Icons (npm: lucide) → 사용하는 아이콘만 SVG 스프라이트로 만들어 <use href="#i-이름">로 재사용
import {
  ArrowRight, ArrowUp, Award, Bell, BellRing, BookOpen, Bot, Brain, Bug, CalendarCheck, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleCheck, CircleExclamationPoint, ClipboardCheck, Clock, Code, Compass,
  CornerDownLeft, Crown, CurlyBraces, Flame, Gem, GraduationCap, Keyboard, LayoutDashboard, Lightbulb,
  ListChecks, Lock, Map, Menu, MessageCircle, MessageCircleQuestionMark, Milestone, Moon, PartyPopper,
  Pencil, Play, Rocket, RotateCcw, ScanSearch, Sparkle, Square, Star, Sun, Target, Terminal, Trash2,
  Trophy, X, Zap,
  // 교사 대시보드
  Activity, ChartNoAxesColumn, Download, ExternalLink, Eye, Hand, LogIn, LogOut, Monitor, RefreshCw, Search,
  StickyNote, UserCheck, UserX, Users,
} from 'lucide'

const ICONS = {
  'arrow-right': ArrowRight,
  send: ArrowUp,
  award: Award,
  bell: Bell,
  'bell-ring': BellRing,
  book: BookOpen,
  bot: Bot,
  brain: Brain,
  bug: Bug,
  calendar: CalendarCheck,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'circle-check': CircleCheck,
  alert: CircleExclamationPoint,
  clipboard: ClipboardCheck,
  clock: Clock,
  code: Code,
  compass: Compass,
  goto: CornerDownLeft,
  crown: Crown,
  braces: CurlyBraces,
  flame: Flame,
  gem: Gem,
  cap: GraduationCap,
  keyboard: Keyboard,
  dashboard: LayoutDashboard,
  bulb: Lightbulb,
  list: ListChecks,
  lock: Lock,
  map: Map,
  menu: Menu,
  message: MessageCircle,
  help: MessageCircleQuestionMark,
  milestone: Milestone,
  moon: Moon,
  party: PartyPopper,
  pencil: Pencil,
  play: Play,
  rocket: Rocket,
  rotate: RotateCcw,
  scan: ScanSearch,
  sparkle: Sparkle,
  stop: Square,
  star: Star,
  sun: Sun,
  target: Target,
  terminal: Terminal,
  trash: Trash2,
  trophy: Trophy,
  x: X,
  zap: Zap,
  activity: Activity,
  chart: ChartNoAxesColumn,
  download: Download,
  external: ExternalLink,
  eye: Eye,
  hand: Hand,
  login: LogIn,
  logout: LogOut,
  monitor: Monitor,
  refresh: RefreshCw,
  search: Search,
  note: StickyNote,
  'user-check': UserCheck,
  'user-x': UserX,
  users: Users,
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** 앱 시작 시 한 번 호출: 문서에 아이콘 스프라이트를 붙입니다. */
export function mountIconSprite() {
  if (document.getElementById('icon-sprite')) return
  const sprite = document.createElementNS(SVG_NS, 'svg')
  sprite.id = 'icon-sprite'
  sprite.setAttribute('aria-hidden', 'true')
  sprite.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'
  for (const [name, node] of Object.entries(ICONS)) {
    const symbol = document.createElementNS(SVG_NS, 'symbol')
    symbol.id = `i-${name}`
    symbol.setAttribute('viewBox', '0 0 24 24')
    for (const [tag, attrs] of node) {
      const child = document.createElementNS(SVG_NS, tag)
      for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, value)
      symbol.append(child)
    }
    sprite.append(symbol)
  }
  document.body.prepend(sprite)
}

export function icon(name, className = 'icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`
}
