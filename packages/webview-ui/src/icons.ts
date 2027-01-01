// Central icon set for the webview UI. One place maps a UI concept to a
// concrete lucide-react icon, so every surface (web, desktop, VSCode) stays
// consistent and swapping an icon is a one-line change here.
//
// Usage: import { ToolIcon } from './icons.js'; then <ToolIcon size={14} />.
// Icons inherit `currentColor`, so keep the existing wrapping span/className
// (which carries the size/color CSS) and put the icon inside it. The default
// stroke width matches lucide's 2px; pass `size` to match the surrounding
// font-size (~14 for headers, ~12 for inline chips).

export {
  AlertTriangle as WarningIcon,
  Wrench as ToolIcon,
  Brain as ThinkingIcon,
  CornerDownRight as ResultArrowIcon,
  Loader2 as SpinnerIcon,
  Paperclip as AttachIcon,
  FileText as DocIcon,
  MessageSquare as ChatIcon,
  Search as SearchIcon,
  SlidersHorizontal as ViewOptionsIcon,
  Folder as FolderIcon,
  FolderPlus as RegisterFolderIcon,
  Ban as NoFolderIcon,
  Bot as AgentIcon,
  FolderKanban as ProjectsIcon,
  Settings as SettingsIcon,
  Trash2 as DeleteIcon,
  Pin as PinIcon,
  PinOff as UnpinIcon,
  ArchiveRestore as RestoreIcon,
  Pencil as EditIcon,
  X as CloseIcon,
  Lock as LockIcon,
  ShieldCheck as SupervisorIcon,
  Lightbulb as TipIcon,
  GitBranch as GitIcon,
  ScrollText as LogsIcon,
  SquareCheck as TaskIcon,
  Container as ContainerIcon,
  Copy as CopyIcon,
  ArrowLeft as BackIcon,
  ArrowUp as UpIcon,
  ChevronDown as ChevronDownIcon,
  ChevronUp as ChevronUpIcon,
  ChevronRight as ChevronRightIcon,
  Plus as AddIcon,
  Check as CheckIcon,
  Pause as PauseIcon,
  Play as ActivateIcon,
  Circle as StatusIcon,
  Archive as ArchiveIcon,
  Mic as MicIcon,
  Puzzle as PluginIcon,
  PanelsTopLeft as CanvasIcon,
  PanelRightClose as HidePanelIcon,
  PanelRightOpen as ShowPanelIcon,
  Info as DetailsIcon,
  Ellipsis as MoreIcon,
  Circle as StepPendingIcon,
  CircleDot as StepRunningIcon,
  CircleCheck as StepDoneIcon,
  CircleSlash as StepSkippedIcon,
} from 'lucide-react';
