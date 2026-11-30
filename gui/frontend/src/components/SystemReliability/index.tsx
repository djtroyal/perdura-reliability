import { diagramFitPadding } from '../shared/diagramViewport'
import { useSystemLifecycleNavigation } from '../shared/useSystemLifecycleNavigation'
import DropdownDetails from '../shared/DropdownDetails'
import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  MarkerType,
  BackgroundVariant,
  NodeResizer,
  NodeChangeset,
  EdgeChangeset,
  type Node,
  type Edge,
  type Connection,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  Plus, Play, Trash2, LayoutGrid, Copy, Clipboard, Scissors, MessageSquarePlus, Repeat2,
  Minus, AlertTriangle, ArrowRightLeft, Pencil, Shapes, Magnet, Boxes, Component,
} from 'lucide-react'
import {
  computeRBD, validateRBD, convertRBDToFTA, RBDResponse, RBDValidationResponse,
  SystemConversionReport, FTNode, FTEdge,
} from '../../api/client'
import { CanvasErrorBoundary, sanitizeNodeChanges, sanitizeNodes } from '../shared/CanvasErrorBoundary'
import { createFolioState, useFolioState, useRevision, useUnits, writeFolioState, getProjectState, beginFolioRequest, readFolioState } from '../../store/project'
import { useUiPreference } from '../../store/uiPreferences'
import FolioBar from '../shared/FolioBar'
import LibraryPanel, { LibraryItem } from '../shared/LibraryPanel'
import { computeCDF, DIST_OPTIONS, DIST_PARAMS } from '../FaultTree'
import { useReliabilitySources } from '../shared/ldaFolios'
import { resolveLinkedNodes, analysisSourceFingerprint, nodeSourceRef, sourceId, resolveReliabilitySource } from '../shared/reliabilitySources'
import { rbdCalculationContext, clearRbdSourceMetadata } from './rbdRequest'
import ExportDiagramButton from '../shared/ExportDiagramButton'
import CanvasAssetControls from '../shared/CanvasAssetControls'
import DiagramLayoutMenu from '../shared/DiagramLayoutMenu'
import { useMeasuredDiagramLayout } from '../shared/useMeasuredDiagramLayout'
import { DiagramFullscreenButton, useDiagramFullscreen } from '../shared/useDiagramFullscreen'
import { normalizeLayoutOptions, layoutDensity, type DiagramLayoutOptions } from '../shared/adaptiveDiagramLayout.mjs'
import { fitReactFlowForExport } from '../shared/exportDiagram'
import ExportResultsButton from '../shared/ExportResultsButton'
import { semanticNumericStep } from '../shared/numericSteps'
import Plot from '../shared/ExportablePlot'
import Latex from '../shared/Latex'
import { useShortcuts } from '../shared/KeyboardShortcuts'
import SystemConversionDialog, { ConversionProvenance } from '../shared/SystemConversionDialog'
import { layoutConvertedGraph } from '../shared/systemConversionLayout'
import { toast } from '../shared/toast'
import { adaptiveConnectorOffset, layoutHorizontalGraph } from '../shared/adaptiveDiagramLayout.mjs'
import AdaptiveOrthogonalEdge from '../shared/AdaptiveOrthogonalEdge'
import { nextRbdEdgeId, normalizeRbdEdges } from './rbdEdges'
import RbdAnalysisLibrary, { type RbdLibraryAnalysis } from './RbdAnalysisLibrary'
import SystemLifecycle from './SystemLifecycle'
import type { LifecycleState } from '../../api/systemTools'
import { handleTabKey } from '../shared/tabKeyboard'
import type { SystemStarterResult } from '../../api/systemDefinition'
import {
  annotationFillColor, PencilCanvasOverlay, ShapeAnnotationPalette, VectorAnnotationNode,
  normalizeFreehandGesture, type DiagramPoint, type PencilMode, type VectorShape,
} from '../shared/DiagramDrawing'

// --- Custom node components ---

const RBD_PALETTE: Record<string, { label: string; accent: string; fill: string; text: string }> = {
  emerald: { label: 'Emerald', accent: '#10b981', fill: '#ecfdf5', text: '#022c22' },
  teal: { label: 'Teal', accent: '#14b8a6', fill: '#f0fdfa', text: '#042f2e' },
  cyan: { label: 'Cyan', accent: '#06b6d4', fill: '#ecfeff', text: '#083344' },
  blue: { label: 'Blue', accent: '#3b82f6', fill: '#eff6ff', text: '#172554' },
  indigo: { label: 'Indigo', accent: '#6366f1', fill: '#eef2ff', text: '#1e1b4b' },
  violet: { label: 'Violet', accent: '#8b5cf6', fill: '#f5f3ff', text: '#2e1065' },
  rose: { label: 'Rose', accent: '#f43f5e', fill: '#fff1f2', text: '#4c0519' },
  red: { label: 'Red', accent: '#ef4444', fill: '#fef2f2', text: '#450a0a' },
  orange: { label: 'Orange', accent: '#f97316', fill: '#fff7ed', text: '#431407' },
  amber: { label: 'Amber', accent: '#f59e0b', fill: '#fffbeb', text: '#451a03' },
  lime: { label: 'Lime', accent: '#84cc16', fill: '#f7fee7', text: '#1a2e05' },
  slate: { label: 'Slate', accent: '#64748b', fill: '#f8fafc', text: '#0f172a' },
}

const RBD_DENSITY_LEVELS = ['dense', 'compact', 'comfortable', 'spacious', 'expanded'] as const
type RBDDensity = typeof RBD_DENSITY_LEVELS[number]
const RBD_DENSITY: Record<RBDDensity, { label: string; width: string; widthPx: number; text: string; gap: number }> = {
  dense: { label: 'Dense', width: 'w-24', widthPx: 96, text: 'text-[10px]', gap: 120 },
  compact: { label: 'Compact', width: 'w-28', widthPx: 112, text: 'text-[11px]', gap: 145 },
  comfortable: { label: 'Comfortable', width: 'w-36', widthPx: 144, text: 'text-xs', gap: 180 },
  spacious: { label: 'Spacious', width: 'w-44', widthPx: 176, text: 'text-[13px]', gap: 215 },
  expanded: { label: 'Expanded', width: 'w-52', widthPx: 208, text: 'text-sm', gap: 250 },
}

function normalizeDensity(value: unknown): RBDDensity {
  return RBD_DENSITY_LEVELS.includes(value as RBDDensity) ? value as RBDDensity : 'comfortable'
}

function componentReliabilityPreview(
  data: Record<string, unknown>,
  systemMissionTime: string,
): number | undefined {
  if (data.sourceError) return undefined
  const distribution = String(data.distribution ?? '')
  if (!distribution || !DIST_PARAMS[distribution]) {
    const direct = Number(data.reliability)
    return Number.isFinite(direct) ? direct : undefined
  }
  const rawOverride = data.mission_time
  const hasOverride = rawOverride != null && String(rawOverride).trim() !== ''
  const time = Number(hasOverride ? rawOverride : systemMissionTime)
  if (!Number.isFinite(time) || time < 0) return undefined
  const value = 1 - computeCDF(
    distribution,
    (data.dist_params ?? {}) as Record<string, number>,
    time,
  )
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined
}

function AnnotationTargetHandles() {
  const className = '!pointer-events-none !h-2 !w-2 !border-0 !bg-transparent'
  return <>
    <Handle id="annotation-target-top" type="target" position={Position.Top} isConnectable={false} className={className} />
    <Handle id="annotation-target-right" type="target" position={Position.Right} isConnectable={false} className={className} />
    <Handle id="annotation-target-bottom" type="target" position={Position.Bottom} isConnectable={false} className={className} />
    <Handle id="annotation-target-left" type="target" position={Position.Left} isConnectable={false} className={className} />
  </>
}

function SourceNode({ data, selected }: NodeProps) {
  return (
    <div className="relative flex flex-col items-center gap-1" title="Success-flow source terminal">
      <AnnotationTargetHandles />
      <div className={`h-9 w-9 rounded-full border-[5px] border-slate-700 bg-white shadow-xs ${selected ? 'ring-4 ring-blue-100' : ''}`} />
      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-white">{String(data.label || 'Source')}</span>
      <Handle id="rbd-output" type="source" position={Position.Right} className="!h-2.5 !w-2.5 !bg-slate-600" />
    </div>
  )
}

function SinkNode({ data, selected }: NodeProps) {
  return (
    <div className="relative flex flex-col items-center gap-1" title="Success-flow sink terminal">
      <AnnotationTargetHandles />
      <Handle id="rbd-input" type="target" position={Position.Left} className="!bg-gray-400" />
      <div className={`h-9 w-9 rounded-full bg-slate-800 shadow-xs ${selected ? 'ring-4 ring-blue-100' : ''}`} />
      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-white">{String(data.label || 'Sink')}</span>
    </div>
  )
}

function ComponentNode({ data, selected }: NodeProps) {
  const density = normalizeDensity(data.displayDensity)
  const preset = RBD_DENSITY[density]
  const palette = RBD_PALETTE[String(data.diagramColor ?? 'emerald')] ?? RBD_PALETTE.emerald
  const reliability = Number(data.computedReliability ?? data.reliability ?? 0.9)
  const issue = Boolean(data.validationIssue)
  const highlighted = Boolean(data.highlighted)
  return (
    <div className={`relative rounded-md border-2 px-3 py-2 shadow-xs ${preset.width} ${preset.text} ${
      issue ? 'ring-4 ring-rose-100' : highlighted ? 'ring-4 ring-amber-100' : selected ? 'ring-4 ring-blue-100' : ''
    }`} style={{ borderColor: issue ? '#f43f5e' : palette.accent, backgroundColor: palette.fill, color: palette.text }}>
      <AnnotationTargetHandles />
      <Handle id="rbd-input" type="target" position={Position.Left} className="!h-2.5 !w-2.5"
        style={{ backgroundColor: palette.accent }} />
      <div className="break-words text-center font-semibold">{String(data.label || 'Reliability block')}</div>
      {data.showNodeIds !== false && data.blockId != null && (
        <div className="mt-0.5 text-center font-mono text-[9px] opacity-45">{String(data.blockId)}</div>
      )}
      <div className="mt-1 text-center font-mono text-[10px] opacity-70">{data.sourceError ? 'Source unavailable' : `R = ${Number.isFinite(reliability) ? reliability.toFixed(6) : '—'}`}</div>
      {data.systemRef != null && (
        <div className="mt-1 truncate rounded bg-blue-100/80 px-1 py-0.5 text-center text-[9px] font-medium text-blue-800"
          title="Identity linked to the canonical System Definition">
          ◇ System Definition
        </div>
      )}
      {Boolean(data.requiresReliabilityModel) && (
        <div className="mt-1 rounded bg-rose-100 px-1 py-0.5 text-center text-[9px] font-medium text-rose-800">
          Reliability model required
        </div>
      )}
      {data.description != null && String(data.description).trim() && (
        <div className="mt-1 whitespace-pre-line break-words border-t border-current/10 pt-1 text-[9px] font-normal opacity-65">
          {String(data.description)}
        </div>
      )}
      {data.ccf_group != null && String(data.ccf_group) !== '' && (
        <div className="mt-1 truncate rounded bg-white/60 px-1 text-center text-[9px] text-amber-700">
          CCF {String(data.ccf_group)} · β={String(data.ccf_beta ?? 0.1)}
        </div>
      )}
      {data.ldaSourceName != null && (
        <div className="mt-0.5 truncate text-center text-[9px] text-blue-600" title={String(data.ldaSourceName)}>
          {String(data.ldaSourceName)}
        </div>
      )}
      {data.linkedAnalysisName != null && (
        <div className="mt-1 truncate rounded bg-cyan-100/80 px-1 py-0.5 text-center text-[9px] font-medium text-cyan-800"
          title={`Linked RBD analysis: ${String(data.linkedAnalysisName)}`}>
          ↗ {String(data.linkedAnalysisName)}
        </div>
      )}
      {Number(data.mirrorCount ?? 1) > 1 && (
        <div className="mt-1 truncate rounded bg-violet-100/80 px-1 py-0.5 text-center text-[9px] font-medium text-violet-800"
          title="Every mirrored occurrence shares one logical component survival variable">
          ⧉ Mirrored · {String(data.mirrorCount)} occurrences
        </div>
      )}
      <Handle id="rbd-output" type="source" position={Position.Right} className="!h-2.5 !w-2.5"
        style={{ backgroundColor: palette.accent }} />
    </div>
  )
}

function VotingNode({ data, selected }: NodeProps) {
  const inputCount = Number(data.inputCount ?? 0)
  const k = Number(data.k ?? 2)
  const issue = Boolean(data.validationIssue)
  const highlighted = Boolean(data.highlighted)
  return (
    <div className={`relative flex min-h-16 w-24 flex-col items-center justify-center rounded-xl border-2 bg-violet-50 px-2 py-2 text-violet-950 shadow-xs ${
      issue ? 'border-rose-500 ring-4 ring-rose-100'
        : highlighted ? 'border-violet-600 ring-4 ring-amber-100'
          : selected ? 'border-violet-600 ring-4 ring-blue-100' : 'border-violet-400'
    }`} title="Perfect k-out-of-n voting junction">
      <AnnotationTargetHandles />
      <Handle id="rbd-input" type="target" position={Position.Left}
        className="!h-2.5 !w-2.5 !bg-violet-500" />
      <div className="text-center text-[9px] font-semibold uppercase tracking-wide text-violet-500">
        K-out-of-N
      </div>
      <div className="font-mono text-lg font-bold leading-5">{k} / {inputCount || '—'}</div>
      <div className="max-w-full truncate text-[9px] text-violet-600">
        {String(data.label || 'Voting junction')}
      </div>
      {data.showNodeIds !== false && data.voteId != null && (
        <div className="mt-0.5 font-mono text-[8px] opacity-45">{String(data.voteId)}</div>
      )}
      <Handle id="rbd-output" type="source" position={Position.Right}
        className="!h-2.5 !w-2.5 !bg-violet-500" />
    </div>
  )
}

function RBDAnnotationNode({ data, selected, width, height }: NodeProps) {
  const palette = RBD_PALETTE[String(data.color ?? 'amber')] ?? RBD_PALETTE.amber
  if (data.annotationKind === 'shape' || data.annotationKind === 'freehand') {
    return <VectorAnnotationNode data={data} selected={selected} width={width} height={height}
      palette={palette} dataAttribute="data-rbd-drawing" />
  }
  const shape = String(data.shape ?? 'rounded')
  const shapeClass = shape === 'rectangle' ? 'rounded-none'
    : shape === 'oval' ? 'rounded-[50%] px-8' : shape === 'capsule' ? 'rounded-full px-7' : 'rounded-lg'
  return <>
    <NodeResizer isVisible={selected} minWidth={100} minHeight={44} color={palette.accent} />
    <div data-rbd-annotation title={String(data.text ?? '')}
      className={`relative overflow-hidden whitespace-pre-wrap break-words border px-3 py-2 text-[11px] leading-4 shadow-xs ${shapeClass}`}
      style={{
        width: Number(width) > 0 ? Number(width) : 192,
        height: Number(height) > 0 ? Number(height) : 64,
        borderColor: palette.accent,
        backgroundColor: annotationFillColor(palette.fill, Number(data.fillOpacity ?? 100)),
        color: palette.text,
      }}>
      {String(data.text ?? 'Diagram note')}
      {(['top', 'right', 'bottom', 'left'] as const).map(side => (
        <Handle key={side} id={`annotation-${side}`} type="source" isConnectable={false}
          position={{ top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left }[side]}
          className="!h-2 !w-2 !border-0 !bg-transparent" />
      ))}
    </div>
  </>
}

const nodeTypes = {
  source: SourceNode,
  sink: SinkNode,
  component: ComponentNode,
  kofn: VotingNode,
  annotation: RBDAnnotationNode,
}
const edgeTypes = { adaptiveOrthogonal: AdaptiveOrthogonalEdge }
const RBD_SNAP_GRID: [number, number] = [20, 20]

const DEFAULT_NODES: Node[] = [
  { id: 'source', type: 'source', position: { x: 50, y: 200 }, data: { label: 'Source' } },
  { id: 'sink', type: 'sink', position: { x: 600, y: 200 }, data: { label: 'Sink' } },
]

interface CanvasState {
  lifecycle?: LifecycleState
  nodes: Node[]
  edges: Edge[]
  annotations?: Node[]
  result?: RBDResponse | null
  sourceStale?: boolean
  sourceStaleReason?: string
  missionTime?: string
  density?: RBDDensity
  layoutOptions?: DiagramLayoutOptions
  connectorStyle?: 'smoothstep' | 'bezier' | 'straight'
  snapToGrid?: boolean
  showNodeIds?: boolean
  conversionProvenance?: ConversionProvenance
  autoFitOnOpen?: boolean
  pendingSystemStarter?: SystemStarterResult
}
const INITIAL_CANVAS: CanvasState = {
  nodes: DEFAULT_NODES, edges: [], annotations: [], missionTime: '1000',
  density: 'comfortable', connectorStyle: 'smoothstep', snapToGrid: false, showNodeIds: true,
}
const LIBRARY_VIEWS = ['blocks', 'analyses'] as const
const RESULT_VIEWS = ['overview', 'curve', 'paths', 'importance', 'formulas', 'method'] as const

interface RBDClipboard {
  nodes: { id: string; type: string; data: Record<string, unknown>; position: { x: number; y: number } }[]
  edges: Edge[]
}

function isCanonicalSystemNode(node: Node | null | undefined): boolean {
  return Boolean(node?.data?.systemRef)
}

function isCanonicalSystemEdge(edge: Edge | null | undefined): boolean {
  return Boolean(edge?.data?.canonicalLocked)
}

const RELIABILITY_OVERRIDE_KEYS = new Set([
  'reliability', 'distribution', 'dist_params', 'mission_time',
  'ldaSource', 'ldaSourceName', 'distributionSource', 'linkedAnalysisId', 'linkedAnalysisName',
  'linkedAnalysisMissionTime', 'linkedAnalysisDirty',
])

function withAnalysisReliabilityOverride(
  data: Record<string, unknown>, updates: Record<string, unknown>,
): Record<string, unknown> {
  const keys = Object.keys(updates).filter(key => RELIABILITY_OVERRIDE_KEYS.has(key))
  if (!data.systemRef || !keys.length) return { ...data, ...updates }
  const override = {
    ...((data.analysisReliabilityOverride ?? {}) as Record<string, unknown>),
  }
  keys.forEach(key => {
    if (updates[key] === undefined) delete override[key]
    else override[key] = updates[key]
  })
  return {
    ...data, ...updates, analysisReliabilityOverride: override,
    requiresReliabilityModel: false, starterPlaceholder: false,
  }
}

function resolveBlockIds(nodes: Node[]): Map<string, string> {
  const resolved = new Map<string, string>()
  const used = new Set<string>()
  for (const node of nodes.filter(item => item.type === 'component')) {
    const candidate = String(node.data.blockId ?? '').toUpperCase()
    if (/^BLK-\d+$/.test(candidate) && !used.has(candidate)) {
      resolved.set(node.id, candidate); used.add(candidate)
    }
  }
  for (const node of nodes.filter(item => item.type === 'component')) {
    if (resolved.has(node.id)) continue
    let sequence = 1
    while (used.has(`BLK-${sequence}`)) sequence += 1
    const id = `BLK-${sequence}`
    resolved.set(node.id, id); used.add(id)
  }
  return resolved
}

function resolveVotingIds(nodes: Node[]): Map<string, string> {
  const resolved = new Map<string, string>()
  nodes.filter(node => node.type === 'kofn').forEach((node, index) => {
    resolved.set(node.id, `VOTE-${index + 1}`)
  })
  return resolved
}

function sameSelectedNodeView(a: Node, b: Node): boolean {
  if (a.id !== b.id || a.type !== b.type
      || a.position.x !== b.position.x || a.position.y !== b.position.y
      || a.width !== b.width || a.height !== b.height) return false
  const aData = a.data as Record<string, unknown>
  const bData = b.data as Record<string, unknown>
  const aKeys = Object.keys(aData)
  const bKeys = Object.keys(bData)
  return aKeys.length === bKeys.length
    && aKeys.every(key => Object.prototype.hasOwnProperty.call(bData, key)
      && Object.is(aData[key], bData[key]))
}

interface RBDRequestErrorDetail {
  message: string
  issues?: RBDValidationResponse['issues']
}

function describeRBDRequestError(error: unknown): RBDRequestErrorDetail {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } })?.response
  const detail = response?.data?.detail
  if (typeof detail === 'string') return { message: detail }
  if (Array.isArray(detail)) {
    const messages = detail.map(item => {
      const issue = item as { loc?: unknown[]; msg?: string }
      const location = (issue.loc ?? []).filter(part => part !== 'body').map(String).join(' → ')
      return `${location ? `${location}: ` : ''}${issue.msg ?? 'Invalid input.'}`
    })
    return { message: messages.join(' ') || 'The RBD request contains invalid input.' }
  }
  if (detail && typeof detail === 'object') {
    const structured = detail as { message?: unknown; issues?: RBDValidationResponse['issues'] }
    return {
      message: typeof structured.message === 'string' ? structured.message : 'RBD analysis failed.',
      issues: structured.issues,
    }
  }
  if (response?.status === 422) {
    return { message: 'The RBD request contains invalid input. Review the highlighted model fields and try again.' }
  }
  return { message: error instanceof Error ? error.message : 'RBD analysis failed.' }
}

export default function SystemReliability({ onNavigate }: { onNavigate?: (target: 'fta') => void }) {
  const [persisted, setPersisted, folios] = useFolioState<CanvasState>('system', INITIAL_CANVAS)
  const revision = useRevision()
  const [units] = useUnits()
  const ldaFolios = useReliabilitySources()
  const [libraryView, setLibraryView] = useUiPreference<typeof LIBRARY_VIEWS[number]>('rbd.libraryView', 'blocks', LIBRARY_VIEWS)
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(sanitizeNodes(persisted.nodes ?? []))
  const [annotations, setAnnotations, onAnnotationsChange] = useNodesState<Node>(
    sanitizeNodes(persisted.annotations ?? []),
  )
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    normalizeRbdEdges(persisted.edges),
  )
  const [selectedNode, setSelectedNode] = useState<Node | null>(null)
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [pencilMode, setPencilMode] = useState<PencilMode | null>(null)
  const [result, setResult] = useState<RBDResponse | null>(persisted.result ?? null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validation, setValidation] = useState<RBDValidationResponse | null>(null)
  const [showValidationIssues, setShowValidationIssues] = useState(false)
  const [rightPaneMode, setRightPaneMode] = useState<'properties' | 'results'>('results')
  const [resultTab, setResultTab] = useUiPreference<typeof RESULT_VIEWS[number]>('rbd.resultTab', 'overview', RESULT_VIEWS)
  const [clipboard, setClipboard] = useState<RBDClipboard | null>(null)
  const [missionTime, setMissionTime] = useState(persisted.missionTime ?? '1000')
  const [lifecycle, setLifecycle] = useState(persisted.lifecycle)
  const [lifecycleOpen, setLifecycleOpen] = useState(false)
  useSystemLifecycleNavigation('system', folios.activeId, () => setLifecycleOpen(true))
  const [density, setDensity] = useState<RBDDensity>(normalizeDensity(persisted.density))
  const [layoutOptions, setLayoutOptions] = useState(() => normalizeLayoutOptions(persisted.layoutOptions, persisted.density))
  const layoutPending = useRef(false)
  const [connectorStyle, setConnectorStyle] = useState<'smoothstep' | 'bezier' | 'straight'>(persisted.connectorStyle ?? 'smoothstep')
  const [snapToGrid, setSnapToGrid] = useState(Boolean(persisted.snapToGrid))
  const [showNodeIds, setShowNodeIds] = useState(persisted.showNodeIds !== false)
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<string[]>([])
  const [activePathIndex, setActivePathIndex] = useState<number | null>(null)
  const [conversionOpen, setConversionOpen] = useState(false)
  const [conversionLoading, setConversionLoading] = useState(false)
  const [conversionReport, setConversionReport] = useState<SystemConversionReport | null>(null)
  const [conversionName, setConversionName] = useState('')

  // Persist canvas to the project store, debounced. Writing on every drag-move
  // event triggered a store emit (and a full re-render of every subscriber) on
  // each pixel of movement; under rapid dragging this re-render storm could
  // corrupt the canvas and blank the page. Debouncing coalesces a drag into a
  // single write once motion settles, with a flush on unmount so nothing is lost.
  const latest = useRef<CanvasState>({
    nodes, edges, annotations, result, missionTime, density, layoutOptions, connectorStyle, snapToGrid, showNodeIds, lifecycle,
    conversionProvenance: persisted.conversionProvenance,
    pendingSystemStarter: persisted.pendingSystemStarter,
  })
  latest.current = {
    nodes, edges, annotations, result, missionTime, density, layoutOptions, connectorStyle, snapToGrid, showNodeIds, lifecycle,
    conversionProvenance: persisted.conversionProvenance,
    pendingSystemStarter: persisted.pendingSystemStarter,
  }
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const flowWrapperRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const flowInstanceRef = useRef<ReactFlowInstance<Node, Edge> | null>(null)
  const fullscreen = useDiagramFullscreen('Reliability block diagram', () => flowInstanceRef.current)
  const insertionSequenceRef = useRef(0)
  useEffect(() => {
    if (layoutPending.current) return
    if (persistTimer.current) clearTimeout(persistTimer.current)
    persistTimer.current = setTimeout(() => setPersisted(latest.current), 250)
  }, [nodes, edges, annotations, result, missionTime, density, layoutOptions, connectorStyle, snapToGrid, showNodeIds, lifecycle]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    if (persistTimer.current) clearTimeout(persistTimer.current)
    setPersisted(latest.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const seenRevision = useRef(revision)
  const seenFolio = useRef(folios.activeId)
  useEffect(() => {
    if (revision !== seenRevision.current || folios.activeId !== seenFolio.current) {
      seenRevision.current = revision
      seenFolio.current = folios.activeId
      // Discard any pending debounced write so it cannot land in the newly
      // selected folio (it belonged to the previous one).
      if (persistTimer.current) clearTimeout(persistTimer.current)
      setNodes(sanitizeNodes(persisted.nodes ?? DEFAULT_NODES))
      setAnnotations(sanitizeNodes(persisted.annotations ?? []))
      setEdges(normalizeRbdEdges(persisted.edges))
      setSelectedNode(null)
      setSelectedNodeIds([])
      setSelectedEdgeIds([])
      setSelectedAnnotationId(null)
      setPencilMode(null)
      setActivePathIndex(null)
      setResult(persisted.result ?? null)
      setMissionTime(persisted.missionTime ?? '1000')
      setLifecycle(persisted.lifecycle); setLifecycleOpen(false)
      setDensity(normalizeDensity(persisted.density))
      setLayoutOptions(normalizeLayoutOptions(persisted.layoutOptions, persisted.density))
      setConnectorStyle(persisted.connectorStyle ?? 'smoothstep')
      setSnapToGrid(Boolean(persisted.snapToGrid))
      setShowNodeIds(persisted.showNodeIds !== false)
      setRightPaneMode('results')
      setLoading(false)
      setError(null)
      setValidation(null)
      setShowValidationIssues(false)
    }
  }, [revision, folios.activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const transferTargets = useMemo(() => {
    const references = new Map(folios.folios.map(folio => {
      const state = folio.state as CanvasState | undefined
      return [folio.id, (state?.nodes ?? []).map(node => String(node.data.linkedAnalysisId ?? '')).filter(Boolean)]
    }))
    const reachesActive = (start: string, visited = new Set<string>()): boolean => {
      if (start === folios.activeId) return true
      if (visited.has(start)) return false
      visited.add(start)
      return (references.get(start) ?? []).some(next => reachesActive(next, visited))
    }
    return folios.folios.filter(folio => folio.id !== folios.activeId).map(folio => {
      const state = folio.state as CanvasState | undefined
      return {
        id: folio.id, name: folio.name, result: state?.result ?? null,
        dirty: Boolean(folio.dirty), circular: reachesActive(folio.id), state,
      }
    })
  }, [folios.folios, folios.activeId])
  const libraryAnalyses = useMemo<RbdLibraryAnalysis[]>(() => folios.folios.map(folio => {
    const current = folio.id === folios.activeId
    const state = current ? { ...persisted, nodes, edges, result } : folio.state as CanvasState | undefined
    const modelNodes = state?.nodes ?? []
    return {
      id: folio.id, name: folio.name, current,
      circular: current || Boolean(transferTargets.find(target => target.id === folio.id)?.circular),
      stale: Boolean(folio.dirty || state?.sourceStale), staleReason: state?.sourceStaleReason,
      reliability: state?.result?.system_reliability,
      missionTime: state?.result?.mission_time ?? undefined,
      blockCount: modelNodes.filter(node => node.type === 'component').length,
      votingCount: modelNodes.filter(node => node.type === 'kofn').length,
      connectionCount: state?.edges?.length ?? 0,
      searchText: modelNodes.map(node => `${node.data.label ?? ''} ${node.data.description ?? ''} ${node.data.blockId ?? ''}`).join(' '),
    }
  }), [folios.folios, folios.activeId, transferTargets, persisted, nodes, edges, result])
  const openLibraryAnalysis = (id?: string) => {
    if (id === folios.activeId) return
    // Commit edits still waiting for the drag/input debounce to the current
    // analysis before selecting a different one from the library.
    if (persistTimer.current) clearTimeout(persistTimer.current)
    setPersisted(latest.current)
    if (id) folios.select(id)
    else folios.add()
  }
  const materializedNodes = useMemo(() => nodes.map(original => {
    let node = original
    try { node = resolveLinkedNodes(getProjectState(), [original])[0] } catch (error) { node = { ...original, data: { ...original.data, sourceError: (error as Error).message } } }
    const linkedId = String(node.data.linkedAnalysisId ?? '')
    if (!linkedId) return node
    const target = transferTargets.find(item => item.id === linkedId)
    if (!target?.result) return node
    return {
      ...node,
      data: {
        ...node.data,
        reliability: target.result.system_reliability,
        linkedAnalysisName: target.name,
        linkedAnalysisMissionTime: target.result.mission_time,
        linkedAnalysisDirty: target.dirty,
      },
    }
  }), [nodes, transferTargets, ldaFolios])
  const linkedReferenceIssues = useMemo<RBDValidationResponse['issues']>(() => {
    const issues: RBDValidationResponse['issues'] = []
    for (const node of materializedNodes) {
      if (node.data.sourceError) issues.push({ severity: 'error', code: 'INVALID_DISTRIBUTION_SOURCE', node_id: node.id, message: String(node.data.sourceError) })
      if (node.data.requiresReliabilityModel) issues.push({
        severity: 'error', code: 'MISSING_SYSTEM_RELIABILITY_MODEL', node_id: node.id,
        message: `${String(node.data.label ?? node.id)} needs a reliability model before analysis.`,
      })
      const linkedId = String(node.data.linkedAnalysisId ?? '')
      if (!linkedId) continue
      const target = transferTargets.find(item => item.id === linkedId)
      if (!target) issues.push({ severity: 'error', code: 'MISSING_RBD_REFERENCE', node_id: node.id,
        message: `Linked RBD analysis ${String(node.data.linkedAnalysisName ?? linkedId)} no longer exists.` })
      else if (target.circular) issues.push({ severity: 'error', code: 'CIRCULAR_RBD_REFERENCE', node_id: node.id,
        message: `Linking ${target.name} creates a circular analysis dependency.` })
      else if (!target.result) issues.push({ severity: 'warning', code: 'UNEVALUATED_RBD_REFERENCE', node_id: node.id,
        message: `Linked RBD analysis ${target.name} will be calculated automatically with this model.` })
      else if (target.dirty) issues.push({ severity: 'warning', code: 'STALE_RBD_REFERENCE', node_id: node.id,
        message: `Linked RBD analysis ${target.name} will be recalculated automatically because its inputs changed.` })
    }
    return issues
  }, [materializedNodes, transferTargets])
  const resolvedBlockIds = useMemo(() => resolveBlockIds(nodes), [nodes])
  const resolvedVotingIds = useMemo(() => resolveVotingIds(nodes), [nodes])
  const votingInputCounts = useMemo(() => {
    const counts = new Map<string, number>()
    edges.forEach(edge => counts.set(edge.target, (counts.get(edge.target) ?? 0) + 1))
    return counts
  }, [edges])
  const mirrorCounts = useMemo(() => {
    const counts = new Map<string, number>()
    nodes.filter(node => node.type === 'component').forEach(node => {
      const key = String(node.data.component_key ?? node.id)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    })
    return counts
  }, [nodes])
  const selectedAnnotation = annotations.find(node => node.id === selectedAnnotationId) ?? null
  const componentReliabilities = useMemo(() => new Map(
    (result?.components ?? []).map(component => [component.id, component.reliability]),
  ), [result])
  const validationNodeIds = useMemo(() => new Set(
    (validation?.issues ?? []).filter(issue => issue.severity === 'error' && issue.node_id)
      .map(issue => issue.node_id as string),
  ), [validation])

  const displayNodes = useMemo(() => [
    ...materializedNodes.map(node => ({
      ...node,
      data: {
        ...node.data,
        ...(node.type === 'component' ? { blockId: resolvedBlockIds.get(node.id) } : {}),
        ...(node.type === 'kofn' ? {
          voteId: resolvedVotingIds.get(node.id),
          inputCount: votingInputCounts.get(node.id) ?? 0,
        } : {}),
        ...(node.type === 'component' ? {
          component_key: String(node.data.component_key ?? node.id),
          mirrorCount: mirrorCounts.get(String(node.data.component_key ?? node.id)) ?? 1,
        } : {}),
        displayDensity: density,
        showNodeIds,
        computedReliability: nodeSourceRef(node.data)
          ? componentReliabilityPreview(node.data as Record<string, unknown>, missionTime)
          : componentReliabilities.get(node.id) ?? componentReliabilityPreview(node.data as Record<string, unknown>, missionTime),
        validationIssue: validationNodeIds.has(node.id),
        highlighted: highlightedNodeIds.includes(node.id),
      },
    })),
    ...annotations,
  ], [materializedNodes, annotations, resolvedBlockIds, resolvedVotingIds, votingInputCounts, mirrorCounts, density, showNodeIds, componentReliabilities, validationNodeIds, highlightedNodeIds, missionTime])

  const annotationEdges = useMemo<Edge[]>(() => annotations.flatMap(annotation => {
    const targetId = String(annotation.data.targetNodeId ?? '')
    const target = nodes.find(node => node.id === targetId)
    if (!target) return []
    const annotationCenter = {
      x: annotation.position.x + Number(annotation.width ?? 192) / 2,
      y: annotation.position.y + Number(annotation.height ?? 64) / 2,
    }
    const targetWidth = target.type === 'component' ? RBD_DENSITY[density].widthPx
      : target.type === 'kofn' ? 96 : 48
    const targetCenter = { x: target.position.x + targetWidth / 2, y: target.position.y + 30 }
    const dx = targetCenter.x - annotationCenter.x
    const dy = targetCenter.y - annotationCenter.y
    const horizontal = Math.abs(dx) >= Math.abs(dy)
    const sourceSide = horizontal ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top')
    const targetSide = horizontal ? (dx >= 0 ? 'left' : 'right') : (dy >= 0 ? 'top' : 'bottom')
    const palette = RBD_PALETTE[String(annotation.data.color ?? 'amber')] ?? RBD_PALETTE.amber
    return [{
      id: `annotation-edge:${annotation.id}`,
      source: annotation.id,
      target: target.id,
      sourceHandle: `annotation-${sourceSide}`,
      targetHandle: `annotation-target-${targetSide}`,
      type: 'straight',
      selectable: false,
      focusable: false,
      data: { isAnnotation: true },
      markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: palette.accent },
      style: {
        stroke: palette.accent,
        strokeWidth: 1.3,
        strokeDasharray: '5 4',
        opacity: 0.9,
      },
    }]
  }), [annotations, nodes, density])

  const activePathConnectorIds = useMemo(() => {
    const ids = new Set<string>()
    if (activePathIndex == null || !result) return ids
    const exactEdgeIds = result.path_edge_ids?.[activePathIndex]
    if (exactEdgeIds?.length) {
      exactEdgeIds.forEach(id => ids.add(id))
      return ids
    }
    const componentIds = result.path_node_ids?.[activePathIndex]
      ?? nodes.filter(node => result.path_sets[activePathIndex]?.includes(String(node.data.label)))
        .map(node => node.id)
    const source = nodes.find(node => node.type === 'source')?.id
    const sink = nodes.find(node => node.type === 'sink')?.id
    if (!source || !sink) return ids
    const chain = [source, ...componentIds, sink]
    for (let index = 0; index < chain.length - 1; index += 1) {
      const edge = edges.find(candidate =>
        candidate.source === chain[index] && candidate.target === chain[index + 1])
      if (edge) ids.add(edge.id)
    }
    return ids
  }, [activePathIndex, result, nodes, edges])

  const displayEdges = useMemo(() => {
    const outgoingCounts = new Map<string, number>()
    const incomingCounts = new Map<string, number>()
    for (const edge of edges) {
      outgoingCounts.set(edge.source, (outgoingCounts.get(edge.source) ?? 0) + 1)
      incomingCounts.set(edge.target, (incomingCounts.get(edge.target) ?? 0) + 1)
    }
    return [
      ...edges.map(edge => {
        const adaptiveRoute = (edge.data as {
          adaptiveRoute?: { offset?: number; lane?: number }
        } | undefined)?.adaptiveRoute
        const selected = Boolean(edge.selected)
        const pathHighlighted = activePathConnectorIds.has(edge.id)
        const flowing = selected || pathHighlighted
        const stroke = selected ? '#2563eb' : pathHighlighted ? '#f59e0b' : '#64748b'
        return {
          ...edge,
          data: {
            ...edge.data,
            adaptiveRoute: {
              ...adaptiveRoute,
              orientation: 'horizontal',
              trunk: (outgoingCounts.get(edge.source) ?? 0) > 1 ? 'source'
                : (incomingCounts.get(edge.target) ?? 0) > 1 ? 'target' : 'midpoint',
              offset: adaptiveConnectorOffset(density, connectorStyle),
            },
          },
          sourceHandle: 'rbd-output',
          targetHandle: 'rbd-input',
          type: connectorStyle === 'smoothstep' ? 'adaptiveOrthogonal' : connectorStyle,
          interactionWidth: 24,
          animated: flowing,
          className: [edge.className, pathHighlighted ? 'rbd-path-connector' : '']
            .filter(Boolean).join(' '),
          markerEnd: {
            type: MarkerType.ArrowClosed, width: flowing ? 20 : 16,
            height: flowing ? 20 : 16, color: stroke,
          },
          style: {
            ...edge.style,
            stroke,
            strokeWidth: flowing ? 3.2 : 1.7,
            ...(selected ? { filter: 'drop-shadow(0 0 2px rgba(37, 99, 235, 0.5))' } : {}),
            ...(pathHighlighted && !selected
              ? { filter: 'drop-shadow(0 0 2px rgba(245, 158, 11, 0.6))' } : {}),
          },
        }
      }),
      ...annotationEdges,
    ]
  }, [edges, annotationEdges, connectorStyle, activePathConnectorIds, density])

  // React Flow selection callbacks carry the node snapshot from the click.
  // Keep Properties bound to the current persisted/materialized node so a
  // subsequent field edit, mirror update, or linked-analysis refresh appears
  // immediately instead of leaving the original click snapshot on screen.
  useEffect(() => {
    if (!selectedNode || selectedNode.type === 'annotation') return
    const current = displayNodes.find(node => node.id === selectedNode.id)
    if (!current) return
    setSelectedNode(previous =>
      previous && previous.id === current.id && !sameSelectedNodeView(previous, current)
        ? current : previous)
  }, [displayNodes, selectedNode?.id])

  const invalidateResult = useCallback(() => {
    setResult(null)
    setHighlightedNodeIds([])
    setActivePathIndex(null)
  }, [])

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return
    const source = nodes.find(node => node.id === connection.source)
    const target = nodes.find(node => node.id === connection.target)
    if (!source || !target || source.type === 'sink' || target.type === 'source') return
    invalidateResult()
    setEdges(current => {
      // Check the live state inside the functional update. Two connections can
      // complete before React commits a render, so a closure-level check is not
      // sufficient to prevent duplicate/colliding edges.
      if (current.some(edge =>
        edge.source === connection.source && edge.target === connection.target)) return current
      return addEdge({
        ...connection,
        id: nextRbdEdgeId(current),
        sourceHandle: 'rbd-output',
        targetHandle: 'rbd-input',
      }, current)
    })
  }, [nodes, setEdges, invalidateResult])

  const onNodesChangeWrapped = useCallback((changes: NodeChangeset) => {
    const annotationIds = new Set(annotations.map(node => node.id))
    const updates = changes.toArray()
    const annotationChanges = updates.filter(change => 'id' in change && annotationIds.has(change.id))
    const modelChanges = updates.filter(change =>
      (!('id' in change) || !annotationIds.has(change.id))
      && !(change.type === 'remove' && isCanonicalSystemNode(
        nodes.find(node => node.id === change.id),
      )))
    if (modelChanges.length) onNodesChange(new NodeChangeset(sanitizeNodeChanges(modelChanges)))
    if (annotationChanges.length) onAnnotationsChange(new NodeChangeset(sanitizeNodeChanges(annotationChanges)))
  }, [annotations, nodes, onNodesChange, onAnnotationsChange])

  const onEdgesChangeWrapped = useCallback((changes: EdgeChangeset) => {
    const allowed = changes.toArray().filter(change => !(change.type === 'remove'
      && isCanonicalSystemEdge(edges.find(edge => edge.id === change.id))))
    if (allowed.length) onEdgesChange(new EdgeChangeset(allowed))
  }, [edges, onEdgesChange])

  const onSelectionChange = useCallback(({
    nodes: selected,
    edges: selectedEdges,
  }: { nodes: Node[]; edges: Edge[] }) => {
    if (selected.length || selectedEdges.length) {
      setActivePathIndex(current => current == null ? current : null)
      setHighlightedNodeIds(current => current.length ? [] : current)
    }
    const selectedAnnotations = selected.filter(node => node.type === 'annotation')
    const selectedModelNodes = selected.filter(node => node.type !== 'annotation')
    const nextAnnotationId = selectedAnnotations[0]?.id ?? null
    const nextNodeIds = selectedModelNodes.map(node => node.id)
    const nextEdgeIds = selectedEdges
      .filter(edge => !String(edge.id).startsWith('annotation-edge:'))
      .map(edge => edge.id)
    setSelectedAnnotationId(current =>
      current === nextAnnotationId ? current : nextAnnotationId)
    setSelectedNodeIds(current =>
      current.length === nextNodeIds.length
        && current.every((id, index) => id === nextNodeIds[index])
        ? current : nextNodeIds)
    setSelectedEdgeIds(current =>
      current.length === nextEdgeIds.length
        && current.every((id, index) => id === nextEdgeIds[index])
        ? current : nextEdgeIds)
    const nextNode = selectedModelNodes[0] ?? null
    setSelectedNode(current => current?.id === nextNode?.id ? current : nextNode)
  }, [])

  const nextComponentId = useCallback(() => {
    let sequence = 1
    const used = new Set(nodes.map(node => node.id))
    while (used.has(`c${sequence}`)) sequence += 1
    return `c${sequence}`
  }, [nodes])

  const nextVotingId = useCallback(() => {
    let sequence = 1
    const used = new Set(nodes.map(node => node.id))
    while (used.has(`vote${sequence}`)) sequence += 1
    return `vote${sequence}`
  }, [nodes])

  const visibleInsertionPoint = useCallback((offset = 0) => {
    const wrapper = flowWrapperRef.current
    const instance = flowInstanceRef.current
    if (!wrapper || !instance) return { x: 260 + offset * 18, y: 160 + offset * 18 }
    const rect = wrapper.getBoundingClientRect()
    return instance.screenToFlowPosition({
      x: rect.left + rect.width * 0.52 + offset * 14,
      y: rect.top + rect.height * 0.48 + offset * 14,
    })
  }, [])

  const addComponent = () => {
    const id = nextComponentId()
    const sequence = insertionSequenceRef.current++ % 5
    const newNode: Node = {
      id,
      type: 'component',
      position: visibleInsertionPoint(sequence),
      data: {
        label: `Reliability block ${resolvedBlockIds.size + 1}`,
        description: '', reliability: 0.9,
      },
    }
    invalidateResult()
    setNodes(current => [...current, newNode])
    setSelectedNode(newNode)
    setSelectedNodeIds([id])
    setSelectedAnnotationId(null)
    setRightPaneMode('properties')
  }

  const addVotingJunction = () => {
    const id = nextVotingId()
    const sequence = insertionSequenceRef.current++ % 5
    const newNode: Node = {
      id,
      type: 'kofn',
      position: visibleInsertionPoint(sequence),
      data: { label: `Voting junction ${resolvedVotingIds.size + 1}`, k: 2 },
    }
    invalidateResult()
    setNodes(current => [...current, newNode])
    setSelectedNode(newNode)
    setSelectedNodeIds([id])
    setSelectedAnnotationId(null)
    setRightPaneMode('properties')
  }

  const addAnalysisBlock = (target: { id: string; name: string; result: RBDResponse | null; dirty: boolean; circular: boolean }) => {
    if (target.circular) return
    const id = nextComponentId()
    const sequence = insertionSequenceRef.current++ % 5
    const newNode: Node = {
      id, type: 'component', position: visibleInsertionPoint(sequence),
      data: {
        label: target.name,
        description: 'Linked subsystem reliability from another RBD analysis in this project.',
        diagramColor: 'cyan',
        reliability: target.result?.system_reliability ?? 1,
        linkedAnalysisId: target.id,
        linkedAnalysisName: target.name,
        linkedAnalysisMissionTime: target.result?.mission_time,
        linkedAnalysisDirty: target.dirty,
      },
    }
    invalidateResult()
    setNodes(current => [...current, newNode])
    setSelectedNode(newNode); setSelectedNodeIds([id]); setSelectedAnnotationId(null)
    setRightPaneMode('properties')
  }

  const applyLayout = (options: DiagramLayoutOptions) => {
    const nextDensity = layoutDensity(options.mode)
    setLayoutOptions(options)
    setDensity(nextDensity)
    const layoutNodes = nodes.map(node => {
      const measuredHeight = Number(node.measured?.height ?? node.height)
      const estimatedHeight = node.type === 'component'
        ? 52 + (String(node.data.description ?? '').trim() ? 28 : 0)
          + (node.data.linkedAnalysisName ? 18 : 0) + (Number(node.data.mirrorCount ?? 1) > 1 ? 18 : 0)
        : node.type === 'kofn' ? 64 : 58
      return {
        id: node.id,
        kind: node.type === 'component' ? 'event' as const : 'gate' as const,
        width: node.type === 'component' ? RBD_DENSITY[nextDensity].widthPx
          : node.type === 'kofn' ? 96 : 58,
        height: measuredHeight > 0 ? Math.max(measuredHeight, estimatedHeight) : estimatedHeight,
        x: node.position.x,
        y: node.position.y,
      }
    })
    const adaptiveLayout = layoutHorizontalGraph({
      nodes: layoutNodes,
      edges: edges.map(edge => ({ id: edge.id, source: edge.source, target: edge.target })),
      density: nextDensity,
      layoutOptions: options,
      connectorStyle,
      viewportHeight: Math.max(520, flowWrapperRef.current?.clientHeight ?? 0),
      snapToGrid,
    })
    const priorPositions = new Map(nodes.map(node => [node.id, node.position]))
    const nextNodes = nodes.map(node => ({
      ...node,
      position: adaptiveLayout.positions[node.id] ?? node.position,
    }))
    const nextEdges = edges.map(edge => ({
      ...edge,
      data: { ...edge.data, adaptiveRoute: adaptiveLayout.routes[edge.id] },
    }))
    const nextAnnotations = annotations.map(annotation => {
      const targetId = String(annotation.data.targetNodeId ?? '')
      const prior = priorPositions.get(targetId)
      const next = adaptiveLayout.positions[targetId]
      if (!prior || !next) return annotation
      return {
        ...annotation,
        position: {
          x: annotation.position.x + next.x - prior.x,
          y: annotation.position.y + next.y - prior.y,
        },
      }
    })
    setNodes(nextNodes); setEdges(nextEdges); setAnnotations(nextAnnotations)
    if (persistTimer.current) clearTimeout(persistTimer.current)
    const committed = { ...latest.current, nodes: nextNodes, edges: nextEdges,
      annotations: nextAnnotations, density: nextDensity, layoutOptions: options }
    latest.current = committed
    writeFolioState('system', folios.activeId, committed, `layout-${Date.now()}`)
    window.setTimeout(() => flowInstanceRef.current?.fitView({ padding: diagramFitPadding(0.18), duration: 350 }), 30)
  }
  const scheduleLayout = useMeasuredDiagramLayout(applyLayout, options => {
    if (persistTimer.current) clearTimeout(persistTimer.current)
    setLayoutOptions(options); setDensity(layoutDensity(options.mode))
  }, folios.activeId, layoutPending)
  const autoLayout = (options: DiagramLayoutOptions = layoutOptions) => scheduleLayout(options)


  const deleteSelected = () => {
    const selectedAnnotationIds = new Set(
      annotations.filter(annotation => annotation.selected).map(annotation => annotation.id),
    )
    if (selectedAnnotationId) selectedAnnotationIds.add(selectedAnnotationId)
    if (selectedAnnotationIds.size) {
      setAnnotations(current => current.filter(node => !selectedAnnotationIds.has(node.id)))
      setSelectedAnnotationId(null)
      setSelectedEdgeIds([])
      return
    }
    const removable = new Set(selectedNodeIds.filter(id => {
      const node = nodes.find(item => item.id === id)
      return !isCanonicalSystemNode(node)
        && (node?.type === 'component' || node?.type === 'kofn')
    }))
    const removableEdges = new Set(selectedEdgeIds.filter(id =>
      !isCanonicalSystemEdge(edges.find(edge => edge.id === id))))
    if (!removable.size && !removableEdges.size) return
    invalidateResult()
    setNodes(current => current.filter(node => !removable.has(node.id)))
    setEdges(current => current.filter(edge => !removableEdges.has(edge.id)
      && !removable.has(edge.source) && !removable.has(edge.target)))
    setSelectedNode(null)
    setSelectedNodeIds([])
    setSelectedEdgeIds([])
  }

  const copySelected = useCallback((cut = false) => {
    const selected = nodes.filter(node => selectedNodeIds.includes(node.id)
      && (node.type === 'component' || node.type === 'kofn'))
    if (!selected.length) return
    const ids = new Set(selected.map(node => node.id))
    setClipboard({
      nodes: selected.map(node => ({ id: node.id, type: node.type ?? 'component', data: { ...node.data }, position: { ...node.position } })),
      edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)).map(edge => ({ ...edge })),
    })
    if (cut) {
      const removableIds = new Set(selected.filter(node => !isCanonicalSystemNode(node))
        .map(node => node.id))
      if (!removableIds.size) return
      invalidateResult()
      setNodes(current => current.filter(node => !removableIds.has(node.id)))
      setEdges(current => current.filter(edge => !removableIds.has(edge.source)
        && !removableIds.has(edge.target)))
      setSelectedNode(null); setSelectedNodeIds([])
    }
  }, [nodes, edges, selectedNodeIds, setNodes, setEdges, invalidateResult])

  const pasteClipboard = useCallback(() => {
    if (!clipboard?.nodes.length) return
    const existing = new Set(nodes.map(node => node.id))
    const mapping = new Map<string, string>()
    const pasted = clipboard.nodes.map((node, index) => {
      let sequence = 1
      while (existing.has(`c${sequence}`)) sequence += 1
      const id = `c${sequence}`; existing.add(id); mapping.set(node.id, id)
      return {
        ...node, id, selected: true,
        position: { x: node.position.x + 35, y: node.position.y + 35 + index * 2 },
        data: {
          ...node.data, blockId: undefined, component_key: undefined, mirroredFrom: undefined,
          systemRef: undefined, linked: undefined, reliabilityProfileId: undefined,
          reliabilityProfileAdapterId: undefined, canonicalAnalysisReference: undefined,
          label: `${String(node.data.label ?? 'Block')} copy`,
        },
      } as Node
    })
    const pastedEdges = clipboard.edges.map(edge => ({
      ...edge, id: '',
      source: mapping.get(edge.source) as string, target: mapping.get(edge.target) as string,
      data: { ...edge.data, systemRef: undefined, canonicalLocked: undefined },
    }))
    invalidateResult()
    setNodes(current => [...current.map(node => ({ ...node, selected: false })), ...pasted])
    setEdges(current => normalizeRbdEdges([...current, ...pastedEdges]))
    setSelectedNodeIds(pasted.map(node => node.id)); setSelectedNode(pasted[0] ?? null)
    setRightPaneMode('properties')
  }, [clipboard, nodes, setNodes, setEdges, invalidateResult])

  const mirrorSelected = useCallback(() => {
    if (!selectedNode || isCanonicalSystemNode(selectedNode)
      || selectedNode.type !== 'component' || selectedNodeIds.length !== 1) return
    const id = nextComponentId()
    const componentKey = String(selectedNode.data.component_key ?? selectedNode.id)
    const mirrored: Node = {
      ...selectedNode,
      id,
      position: visibleInsertionPoint(insertionSequenceRef.current++ % 5),
      selected: true,
      data: {
        ...selectedNode.data,
        blockId: undefined,
        component_key: componentKey,
        mirroredFrom: componentKey,
      },
    }
    invalidateResult()
    setNodes(current => [
      ...current.map(node => {
        const key = String(node.data.component_key ?? node.id)
        return { ...node, selected: false, data: key === componentKey
          ? { ...node.data, component_key: componentKey } : node.data }
      }),
      mirrored,
    ])
    setSelectedNode(mirrored); setSelectedNodeIds([id]); setSelectedAnnotationId(null)
    setRightPaneMode('properties')
  }, [selectedNode, selectedNodeIds, nextComponentId, visibleInsertionPoint, invalidateResult, setNodes])

  const detachSelectedMirror = useCallback(() => {
    if (!selectedNode || selectedNode.type !== 'component') return
    const previousKey = String(selectedNode.data.component_key ?? selectedNode.id)
    if ((mirrorCounts.get(previousKey) ?? 1) <= 1) return
    const independentKey = selectedNode.id === previousKey
      ? `independent:${selectedNode.id}:${Date.now()}` : selectedNode.id
    invalidateResult()
    setNodes(current => current.map(node => node.id === selectedNode.id ? {
      ...node,
      data: { ...node.data, component_key: independentKey, mirroredFrom: undefined },
    } : node))
    setSelectedNode(previous => previous ? {
      ...previous,
      data: { ...previous.data, component_key: independentKey, mirroredFrom: undefined },
    } : null)
  }, [selectedNode, mirrorCounts, invalidateResult, setNodes])

  const commitAddedAnnotation = (annotation: Node, nextAnnotations: Node[]) => {
    if (persistTimer.current) clearTimeout(persistTimer.current)
    // Preserve any preceding drag/edit as its own history entry.
    writeFolioState('system', folios.activeId, latest.current)
    const nextState = { ...latest.current, annotations: nextAnnotations }
    latest.current = nextState
    writeFolioState(
      'system',
      folios.activeId,
      nextState,
      `annotation-add-${annotation.id}`,
    )
  }

  const addAnnotation = (targetNodeId?: string) => {
    const id = `rbd-annotation-${Date.now()}`
    const newNode: Node = {
      id, type: 'annotation', position: visibleInsertionPoint(1),
      width: 192, height: 64,
      data: { text: 'Diagram note', color: 'amber', shape: 'rounded', fillOpacity: 90, targetNodeId },
    }
    const nextAnnotations = [...annotations, newNode]
    setAnnotations(nextAnnotations)
    commitAddedAnnotation(newNode, nextAnnotations)
    setSelectedAnnotationId(id); setSelectedNode(null); setSelectedNodeIds([]); setRightPaneMode('properties')
  }

  const addShapeAnnotation = (shape: VectorShape = 'rectangle') => {
    const id = `rbd-shape-${Date.now()}-${annotations.length}`
    const newNode: Node = {
      id,
      type: 'annotation',
      position: visibleInsertionPoint(1),
      width: 150,
      height: 100,
      data: {
        annotationKind: 'shape',
        shape,
        color: 'blue',
        fillOpacity: 70,
      },
    }
    const nextAnnotations = [...annotations, newNode]
    setAnnotations(nextAnnotations)
    commitAddedAnnotation(newNode, nextAnnotations)
    setSelectedAnnotationId(id)
    setSelectedNode(null)
    setSelectedNodeIds([])
    setRightPaneMode('properties')
  }

  const completePencilAnnotation = (points: DiagramPoint[], mode: PencilMode) => {
    const gesture = normalizeFreehandGesture(points)
    const id = `rbd-pencil-${Date.now()}-${annotations.length}`
    const newNode: Node = {
      id,
      type: 'annotation',
      position: gesture.position,
      width: gesture.width,
      height: gesture.height,
      data: {
        annotationKind: 'freehand',
        points: gesture.points,
        smooth: mode === 'smooth',
        strokeWidth: 3,
        color: 'blue',
        fillOpacity: 100,
      },
    }
    const nextAnnotations = [...annotations, newNode]
    setAnnotations(nextAnnotations)
    commitAddedAnnotation(newNode, nextAnnotations)
    setPencilMode(null)
    setSelectedAnnotationId(id)
    setSelectedNode(null)
    setSelectedNodeIds([])
    setRightPaneMode('properties')
  }

  const updateSelectedLabel = (label: string) => {
    if (!selectedNode || isCanonicalSystemNode(selectedNode)) return
    invalidateResult()
    const componentKey = String(selectedNode.data.component_key ?? selectedNode.id)
    setNodes(nds => nds.map(n => String(n.data.component_key ?? n.id) === componentKey
      ? { ...n, data: { ...n.data, label } } : n))
    setSelectedNode(prev => prev ? { ...prev, data: { ...prev.data, label } } : null)
  }

  const updateSelectedReliability = (r: string) => {
    if (!selectedNode) return
    invalidateResult()
    const val = parseFloat(r)
    const reliability = isNaN(val) ? 0.9 : Math.max(0, Math.min(1, val))
    const componentKey = String(selectedNode.data.component_key ?? selectedNode.id)
    const updates = { reliability, requiresReliabilityModel: false,
      starterPlaceholder: false }
    setNodes(nds => nds.map(n => String(n.data.component_key ?? n.id) === componentKey
      ? { ...n, data: withAnalysisReliabilityOverride(n.data as Record<string, unknown>, updates) } : n))
    setSelectedNode(prev => prev ? { ...prev,
      data: withAnalysisReliabilityOverride(prev.data as Record<string, unknown>, updates) } : null)
  }

  const updateSelectedDataMulti = (updates: Record<string, unknown>) => {
    if (!selectedNode) return
    updates = clearRbdSourceMetadata(updates)
    invalidateResult()
    const componentKey = String(selectedNode.data.component_key ?? selectedNode.id)
    setNodes(nds => nds.map(n =>
      String(n.data.component_key ?? n.id) === componentKey
        ? { ...n, data: withAnalysisReliabilityOverride(
          n.data as Record<string, unknown>, { component_key: componentKey, ...updates },
        ) } : n
    ))
    setSelectedNode(prev => prev ? { ...prev,
      data: withAnalysisReliabilityOverride(prev.data as Record<string, unknown>, updates) } : null)
  }

  const updateSelectedData = (key: string, value: unknown) => {
    updateSelectedDataMulti({ [key]: value })
  }

  const convertSelectedNodeType = (nextType: 'component' | 'kofn') => {
    if (!selectedNode || isCanonicalSystemNode(selectedNode) || selectedNode.type === nextType) return
    if (!['component', 'kofn'].includes(String(selectedNode.type))) return
    const current = nodes.find(node => node.id === selectedNode.id) ?? selectedNode
    const label = String(current.data.label ?? (nextType === 'kofn' ? 'Voting junction' : 'Reliability block'))
    const nextData = nextType === 'kofn'
      ? {
          label,
          k: 2,
          priorComponentData: { ...current.data },
        }
      : {
          ...((current.data.priorComponentData ?? {}) as Record<string, unknown>),
          label,
          reliability: Number(
            ((current.data.priorComponentData ?? {}) as Record<string, unknown>).reliability ?? 0.9,
          ),
          priorComponentData: undefined,
        }
    const converted: Node = { ...current, type: nextType, data: nextData }
    invalidateResult()
    setNodes(items => items.map(node => node.id === current.id ? converted : node))
    setSelectedNode(converted)
    setSelectedNodeIds([converted.id])
    setSelectedAnnotationId(null)
    setRightPaneMode('properties')
  }

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setActivePathIndex(null)
    setHighlightedNodeIds([])
    if (node.type === 'annotation') {
      setSelectedAnnotationId(node.id); setSelectedNode(null); setSelectedNodeIds([])
    } else {
      setSelectedNode(node); setSelectedNodeIds([node.id]); setSelectedAnnotationId(null)
    }
    setSelectedEdgeIds([])
    setRightPaneMode('properties')
  }, [])

  const onPaneClick = useCallback(() => {
    setSelectedNode(null); setSelectedNodeIds([]); setSelectedEdgeIds([]); setSelectedAnnotationId(null); setHighlightedNodeIds([]); setActivePathIndex(null)
  }, [])

  const canvasFocused = () => Boolean(flowWrapperRef.current?.contains(document.activeElement))
  const hasRemovableSelection = Boolean(selectedAnnotationId)
    || annotations.some(annotation => annotation.selected)
    || selectedEdgeIds.some(id => !isCanonicalSystemEdge(edges.find(edge => edge.id === id)))
    || selectedNodeIds.some(id => {
      const node = nodes.find(node => node.id === id)
      return !isCanonicalSystemNode(node)
        && ['component', 'kofn'].includes(String(node?.type))
    })
  const clearCanvasSelection = () => {
    onPaneClick()
    setNodes(current => current.map(node => ({ ...node, selected: false })))
    setAnnotations(current => current.map(node => ({ ...node, selected: false })))
    setEdges(current => current.map(edge => ({ ...edge, selected: false })))
  }
  const selectAllComponents = () => {
    const selectable = nodes.filter(node => node.type === 'component' || node.type === 'kofn')
    const ids = selectable.map(node => node.id)
    setNodes(current => current.map(node => ({
      ...node, selected: node.type === 'component' || node.type === 'kofn',
    })))
    setSelectedNodeIds(ids); setSelectedNode(selectable[0] ?? null); setSelectedAnnotationId(null)
  }
  useShortcuts([
    { id: 'rbd.delete', label: 'Delete selection', category: 'RBD Canvas', bindings: [{ key: 'Delete' }, { key: 'Backspace' }], scope: 'canvas', keyWhen: canvasFocused, enabled: hasRemovableSelection, handler: deleteSelected },
    { id: 'rbd.clear-selection', label: 'Clear selection', category: 'RBD Canvas', bindings: [{ key: 'Escape' }], scope: 'canvas', keyWhen: canvasFocused, handler: clearCanvasSelection },
    { id: 'rbd.copy', label: 'Copy selected blocks', category: 'RBD Canvas', bindings: [{ key: 'c', mod: true }], scope: 'canvas', keyWhen: canvasFocused, enabled: selectedNodeIds.length > 0, handler: () => copySelected(false) },
    { id: 'rbd.cut', label: 'Cut selected blocks', category: 'RBD Canvas', bindings: [{ key: 'x', mod: true }], scope: 'canvas', keyWhen: canvasFocused, enabled: selectedNodeIds.length > 0, handler: () => copySelected(true) },
    { id: 'rbd.paste', label: 'Paste blocks', category: 'RBD Canvas', bindings: [{ key: 'v', mod: true }], scope: 'canvas', keyWhen: canvasFocused, enabled: Boolean(clipboard), handler: pasteClipboard },
    { id: 'rbd.select-all', label: 'Select all blocks and voting junctions', category: 'RBD Canvas', bindings: [{ key: 'a', mod: true }], scope: 'canvas', keyWhen: canvasFocused, handler: selectAllComponents },
    { id: 'rbd.mirror', label: 'Mirror selected block', category: 'RBD Canvas', bindings: [{ key: 'm', mod: true, shift: true }], scope: 'canvas', keyWhen: canvasFocused, enabled: selectedNode?.type === 'component' && !isCanonicalSystemNode(selectedNode) && selectedNodeIds.length === 1, handler: mirrorSelected },
    { id: 'rbd.auto-layout', label: 'Auto Layout', category: 'RBD Canvas', bindings: [{ key: 'l', mod: true, shift: true }], scope: 'canvas', keyWhen: canvasFocused, handler: autoLayout },
    { id: 'rbd.add-annotation', label: 'Add diagram annotation', category: 'RBD Canvas', scope: 'canvas', handler: () => addAnnotation(selectedNode?.id) },
  ])

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const mission = Number(missionTime)
        const checked = await validateRBD(
          materializedNodes.map(node => ({ id: node.id, type: node.type ?? 'component', data: node.data as Record<string, unknown> })),
          edges.map(edge => ({ id: edge.id, source: edge.source, target: edge.target })),
          Number.isFinite(mission) && mission > 0 ? { mission_time: mission } : undefined,
        )
        if (cancelled) return
        const linkedBlocking = linkedReferenceIssues.some(issue => issue.severity === 'error')
        setValidation(linkedReferenceIssues.length ? {
          ...checked, valid: checked.valid && !linkedBlocking,
          issues: [...linkedReferenceIssues, ...checked.issues],
        } : checked)
      } catch { if (!cancelled) setValidation(null) }
    }, 300)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [materializedNodes, edges, missionTime, linkedReferenceIssues])

  const compute = async () => {
    setError(null)
    setLoading(true)
    writeFolioState('system', folios.activeId, latest.current)
    const projectSnapshot = getProjectState()
    const sourceFingerprint = analysisSourceFingerprint(projectSnapshot, 'system', folios.activeId, latest.current)
    const guard = beginFolioRequest('system', folios.activeId, readFolioState<CanvasState>('system', folios.activeId) ?? latest.current, 'rbd',
      () => rbdCalculationContext(getProjectState(), folios.activeId))
    try {
      const resultCache = new Map<string, RBDResponse>()
      const calculateDependency = async (analysisId: string, trail: string[]): Promise<RBDResponse> => {
        const cached = resultCache.get(analysisId)
        if (cached) return cached
        if (trail.includes(analysisId)) throw new Error(`Circular RBD analysis reference: ${[...trail, analysisId].join(' → ')}`)
        const folio = folios.folios.find(item => item.id === analysisId)
        const state = folio?.state as CanvasState | undefined
        if (!folio || !state) throw new Error(`Linked RBD analysis ${analysisId} no longer exists.`)
        const resolvedNodes: Node[] = []
        for (const node of resolveLinkedNodes(projectSnapshot, state.nodes ?? [])) {
          const linkedId = String(node.data.linkedAnalysisId ?? '')
          if (!linkedId) { resolvedNodes.push(node); continue }
          const dependency = await calculateDependency(linkedId, [...trail, analysisId])
          resolvedNodes.push({ ...node, data: {
            ...node.data, reliability: dependency.system_reliability,
            distribution: undefined, dist_params: undefined, mission_time: undefined,
          } })
        }
        const dependencyMission = Number(state.missionTime)
        let dependencyResult: RBDResponse
        try {
          dependencyResult = await computeRBD(
            resolvedNodes.map(node => ({ id: node.id, type: node.type ?? 'component', data: node.data as Record<string, unknown> })),
            (state.edges ?? []).map(edge => ({ id: edge.id, source: edge.source, target: edge.target })),
            Number.isFinite(dependencyMission) && dependencyMission > 0
              ? { mission_time: dependencyMission, time_points: 101 } : undefined,
          )
        } catch (error: unknown) {
          const described = describeRBDRequestError(error)
          const findings = described.issues?.length
            ? ` ${described.issues.map(issue => issue.message).join(' ')}` : ''
          throw new Error(`Linked RBD analysis “${folio.name}” could not be calculated: ${described.message}${findings}`)
        }
        const recorded = { ...dependencyResult,
          _sourceFingerprint: analysisSourceFingerprint(projectSnapshot, 'system', analysisId),
          _sourceSnapshots: resolvedNodes.flatMap(node => node.data.sourceSnapshot ? [node.data.sourceSnapshot] : []) }
        resultCache.set(analysisId, recorded)
        if (!guard.isCurrent()) throw new Error('Inputs or linked sources changed during calculation. Recalculate.')
        // Preserve current presentation rather than replaying the request's
        // old node positions, annotations, and layout preferences.
        const currentChild = readFolioState<CanvasState>('system', analysisId)
        if (!currentChild) throw new Error(`Linked RBD analysis ${analysisId} no longer exists.`)
        writeFolioState('system', analysisId, { ...currentChild, result: recorded })
        return dependencyResult
      }

      const recursivelyMaterializedNodes: Node[] = []
      for (const node of resolveLinkedNodes(projectSnapshot, nodes)) {
        const linkedId = String(node.data.linkedAnalysisId ?? '')
        if (!linkedId) { recursivelyMaterializedNodes.push(node); continue }
        const dependency = await calculateDependency(linkedId, [folios.activeId])
        recursivelyMaterializedNodes.push({ ...node, data: {
          ...node.data, reliability: dependency.system_reliability,
          linkedAnalysisMissionTime: dependency.mission_time,
          linkedAnalysisDirty: false,
          distribution: undefined, dist_params: undefined, mission_time: undefined,
        } })
      }
      const apiNodes = recursivelyMaterializedNodes.map(n => ({
        id: n.id,
        type: n.type ?? 'component',
        data: n.data as Record<string, unknown>,
      }))
      const apiEdges = edges.map(e => ({ id: e.id, source: e.source, target: e.target }))
      const mission = Number(missionTime)
      const options = Number.isFinite(mission) && mission > 0 ? { mission_time: mission, time_points: 101 } : undefined
      const checked = await validateRBD(apiNodes, apiEdges, options)
      if (!guard.isActive()) return
      writeFolioState('system', folios.activeId, latest.current)
      if (!guard.isCurrent()) throw new Error('Inputs or linked sources changed during calculation. Recalculate.')
      const currentLinkedIssues = linkedReferenceIssues.filter(issue => issue.severity === 'error')
      const combined = currentLinkedIssues.length ? {
        ...checked, valid: false, issues: [...currentLinkedIssues, ...checked.issues],
      } : checked
      setValidation(combined)
      if (!combined.valid) {
        setShowValidationIssues(true)
        setError(`Resolve ${combined.issues.filter(issue => issue.severity === 'error').length} model issue(s) before analysis.`)
        return
      }
      const response = await computeRBD(apiNodes, apiEdges, options)
      if (!guard.isActive()) return
      writeFolioState('system', folios.activeId, latest.current)
      if (!guard.isCurrent()) throw new Error('Inputs or linked sources changed during calculation. Recalculate.')
      const res = { ...response, _sourceFingerprint: sourceFingerprint,
        _sourceSnapshots: recursivelyMaterializedNodes.flatMap(node => node.data.sourceSnapshot ? [node.data.sourceSnapshot] : []) }
      setResult(res)
      setRightPaneMode('results')
      setResultTab('overview')
      setPersisted({ ...latest.current, result: res })
    } catch (e: unknown) {
      if (!guard.isActive()) return
      const described = describeRBDRequestError(e)
      if (described.issues) {
        setValidation({ valid: false, issues: described.issues, summary: {
          nodes: nodes.length,
          components: nodes.filter(n => n.type === 'component').length,
          voting_groups: nodes.filter(n => n.type === 'kofn').length,
          connections: edges.length,
        } })
        setShowValidationIssues(true)
      }
      setError(described.message)
    } finally {
      if (guard.isActive()) setLoading(false)
      guard.finish()
    }
  }

  const beginFTAConversion = async () => {
    const sourceName = folios.folios.find(folio => folio.id === folios.activeId)?.name ?? 'RBD Analysis'
    setConversionName(`${sourceName} — Fault Tree`)
    setConversionReport(null)
    setConversionOpen(true)
    setConversionLoading(true)
    const activeMission = Number(missionTime)
    const analyses = Object.fromEntries(folios.folios.map(folio => {
      const state = folio.id === folios.activeId ? latest.current : folio.state as CanvasState
      const time = Number(state?.missionTime)
      return [folio.id, {
        nodes: (state?.nodes ?? []).map(node => ({
          id: node.id, type: node.type ?? 'component', data: node.data as Record<string, unknown>,
        })),
        edges: (state?.edges ?? []).map(edge => ({ id: edge.id, source: edge.source, target: edge.target })),
        ...(Number.isFinite(time) && time > 0 ? { mission_time: time } : {}),
      }]
    }))
    try {
      setConversionReport(await convertRBDToFTA({
        nodes: nodes.map(node => ({
          id: node.id, type: node.type ?? 'component', data: node.data as Record<string, unknown>,
        })),
        edges: edges.map(edge => ({ id: edge.id, source: edge.source, target: edge.target })),
        ...(Number.isFinite(activeMission) && activeMission > 0 ? { mission_time: activeMission } : {}),
        source_analysis_id: folios.activeId,
        analyses,
      }))
    } catch (cause) {
      setConversionReport({
        convertible: false, exact: false, warnings: [],
        diagnostics: [{ severity: 'error', code: 'CONVERSION_REQUEST_FAILED',
          message: cause instanceof Error ? cause.message : 'Could not validate the conversion.' }],
      })
    } finally {
      setConversionLoading(false)
    }
  }

  const createConvertedFTA = () => {
    if (!conversionReport?.convertible || !conversionReport.nodes || !conversionReport.edges) return
    const sourceName = folios.folios.find(folio => folio.id === folios.activeId)?.name ?? 'RBD Analysis'
    const graph = layoutConvertedGraph(
      'fta', conversionReport.nodes as FTNode[], conversionReport.edges as FTEdge[],
    )
    createFolioState('faultTree', conversionName, {
      schemaVersion: 2,
      nodes: graph.nodes, edges: graph.edges, annotations: [],
      exposureTime: String(conversionReport.target_mission_time ?? missionTime ?? '1000'),
      engine: 'auto', confidenceLevel: '95', nSimulations: '20000', simSeed: '',
      density: 'comfortable', connectorStyle: 'smoothstep', snapToGrid: false,
      showNodeIds: true, result: null, autoFitOnOpen: true,
      conversionProvenance: {
        schemaVersion: 1, sourceKind: 'rbd', sourceAnalysisId: folios.activeId,
        sourceAnalysisName: sourceName, convertedAt: new Date().toISOString(), exact: true,
        verificationMethod: conversionReport.verification?.method ?? 'canonical_roBDD',
        snapshot: true,
      } satisfies ConversionProvenance,
    })
    setConversionOpen(false)
    toast.success(`Created exact Fault Tree Analysis “${conversionName.trim()}”.`)
    onNavigate?.('fta')
  }

  const componentProperties = selectedNode?.type === 'component' ? (() => {
    const linkedSystemBlock = isCanonicalSystemNode(selectedNode)
    const sourceRef = nodeSourceRef(selectedNode.data)
    let liveSource: ReturnType<typeof resolveReliabilitySource> | undefined
    let sourceError = ''
    if (sourceRef) try { liveSource = resolveReliabilitySource(getProjectState(), sourceRef) } catch (error) { sourceError = (error as Error).message }
    const dist = liveSource?.dist ?? String(selectedNode.data.distribution ?? '')
    const distParams = liveSource?.dist_params ?? (selectedNode.data.dist_params ?? {}) as Record<string, number>
    const hasMissionTimeOverride = selectedNode.data.mission_time != null
      && String(selectedNode.data.mission_time).trim() !== ''
    const inheritedMissionTime = Number(missionTime)
    const componentMissionTime = hasMissionTimeOverride
      ? Number(selectedNode.data.mission_time)
      : inheritedMissionTime
    const computedR = !sourceError && dist && Number.isFinite(componentMissionTime) && componentMissionTime >= 0
      ? 1 - computeCDF(dist, distParams, componentMissionTime) : null
    const linkedTarget = transferTargets.find(target => target.id === String(selectedNode.data.linkedAnalysisId ?? ''))
    const componentKey = String(selectedNode.data.component_key ?? selectedNode.id)
    const mirrorCount = mirrorCounts.get(componentKey) ?? 1
  return (
      <div className="space-y-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Reliability block</p>
              <p className="font-mono text-xs text-slate-600">{resolvedBlockIds.get(selectedNode.id)}</p>
            </div>
            <button onClick={deleteSelected} disabled={linkedSystemBlock}
              title={linkedSystemBlock ? 'Canonical blocks are managed in System Definition.' : undefined}
              className="mini-button !border-rose-200 !text-rose-600"><Trash2 size={12} /> Delete</button>
          </div>
        </div>
        {linkedSystemBlock && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-[11px] text-blue-800">
          <p className="font-semibold">Linked System Definition block</p>
          <p className="mt-1 leading-4">Edit identity in System Definition. Reliability and path settings belong to this RBD.</p>
        </div>}
        <label className="block text-xs text-slate-600">Block type
          <select className="field mt-1" value="component" disabled={linkedSystemBlock}
            onChange={event => convertSelectedNodeType(event.target.value as 'component' | 'kofn')}>
            <option value="component">Reliability block</option>
            <option value="kofn">K-out-of-N voting junction</option>
          </select>
        </label>
        {mirrorCount > 1 && <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-[11px] text-violet-800">
          <p className="font-semibold">Mirrored logical component · {mirrorCount} occurrences</p>
          <p className="mt-1 leading-4">Occurrences share one reliability model and all edits; they represent the same physical item.</p>
          <button className="mini-button mt-2" onClick={detachSelectedMirror}>Make this occurrence independent</button>
        </div>}
        <label className="block text-xs text-slate-600">Label
          <input className="field mt-1" value={String(selectedNode.data.label ?? '')}
            disabled={linkedSystemBlock}
            onChange={event => updateSelectedLabel(event.target.value)} />
        </label>
        <label className="block text-xs text-slate-600">Description
          <textarea className="field mt-1 min-h-16 resize-y" value={String(selectedNode.data.description ?? '')}
            onChange={event => updateSelectedData('description', event.target.value)} />
        </label>
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="text-xs text-slate-600">Block color</p>
            {String(selectedNode.data.diagramColor ?? '')
              && String(selectedNode.data.diagramColor) !== 'emerald' && (
              <button type="button" onClick={() => updateSelectedData('diagramColor', undefined)}
                className="text-[9px] font-medium text-slate-500 hover:text-blue-600">
                Reset to default
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(RBD_PALETTE).map(([key, palette]) => (
              <button key={key} type="button" title={palette.label}
                aria-label={`${palette.label} block color`}
                onClick={() => updateSelectedData('diagramColor', key === 'emerald' ? undefined : key)}
                className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                  String(selectedNode.data.diagramColor ?? 'emerald') === key ? 'border-slate-800 ring-2 ring-slate-200' : 'border-white'
                }`} style={{ backgroundColor: palette.accent }} />
            ))}
          </div>
        </div>
        {linkedTarget ? (
          <div className={`rounded-lg border p-3 ${linkedTarget.result && !linkedTarget.dirty
            ? 'border-cyan-200 bg-cyan-50' : 'border-amber-200 bg-amber-50'}`}>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-cyan-700">Linked RBD analysis</p>
            <p className="mt-1 text-xs font-semibold text-slate-800">{linkedTarget.name}</p>
            {linkedTarget.result ? <p className="mt-1 text-[11px] text-slate-600">
              Latest system reliability: <span className="font-mono font-semibold">{linkedTarget.result.system_reliability.toFixed(6)}</span>
              {linkedTarget.result.mission_time != null ? ` at t = ${linkedTarget.result.mission_time}` : ''}
            </p> : <p className="mt-1 text-[11px] text-amber-700">Run the referenced analysis before using this block.</p>}
            {linkedTarget.dirty && <p className="mt-1 text-[10px] text-amber-700">Referenced inputs changed. Running this analysis will recalculate the dependency.</p>}
            <button className="mini-button mt-2" onClick={() => updateSelectedDataMulti({
              linkedAnalysisId: undefined, linkedAnalysisName: undefined,
              linkedAnalysisMissionTime: undefined, linkedAnalysisDirty: undefined,
              reliability: linkedTarget.result?.system_reliability ?? selectedNode.data.reliability,
            })}>Detach and keep snapshot</button>
          </div>
        ) : <>
        <div className="border-t border-slate-100 pt-3">
          <label className="block text-xs text-slate-600">Reliability source
            <select className="field mt-1" value={sourceRef ? sourceId(sourceRef) : String(selectedNode.data.ldaSource ?? '')}
              onChange={event => {
                const source = ldaFolios.find(item => item.id === event.target.value)
                if (!source) updateSelectedDataMulti({ ldaSource: undefined, ldaSourceName: undefined, distributionSource: undefined })
                else updateSelectedDataMulti({
                  distribution: source.dist, dist_params: source.dist_params, ldaSource: source.id, distributionSource: source.sourceRef,
                  ldaSourceName: `${source.name} (${source.moduleLabel})`,
                  requiresReliabilityModel: false, starterPlaceholder: false,
                })
              }}>
              <option value="">Manual / distribution</option>
              {sourceRef && !liveSource && <option value={sourceId(sourceRef)}>Unavailable or incompatible source</option>}
              {ldaFolios.map(source => <option key={source.id} value={source.id}>{source.name} — {source.label}</option>)}
            </select>
          </label>
        </div>
        {sourceError && <p role="alert" className="text-xs text-red-700">{sourceError}</p>}
        {sourceRef && <button type="button" className="mini-button" onClick={() => updateSelectedDataMulti({ ldaSource: undefined, ldaSourceName: undefined, distributionSource: undefined, distribution: dist, dist_params: distParams })}>Use as manual copy</button>}
        <label className="block text-xs text-slate-600">Reliability model
          <select disabled={Boolean(sourceRef)} className="field mt-1" value={dist} onChange={event => {
            const distribution = event.target.value
            if (!distribution || !DIST_PARAMS[distribution]) {
              updateSelectedDataMulti({ distribution: undefined, dist_params: undefined,
                requiresReliabilityModel: false, starterPlaceholder: false })
              return
            }
            const defaults = Object.fromEntries(DIST_PARAMS[distribution].map(parameter => [parameter.key, parameter.default]))
            updateSelectedDataMulti({ distribution, dist_params: defaults,
              requiresReliabilityModel: false, starterPlaceholder: false,
              reliability: Math.max(0, Math.min(1, 1 - computeCDF(distribution, defaults, componentMissionTime))) })
          }}>
            {DIST_OPTIONS.map(option => <option key={option.value} value={option.value}>
              {option.value ? option.label : 'Manual (direct reliability)'}
            </option>)}
          </select>
        </label>
        {dist && DIST_PARAMS[dist] ? (
          <div className="grid grid-cols-2 gap-2">
            {DIST_PARAMS[dist].map(parameter => (
              <label key={parameter.key} className="text-[11px] text-slate-500">{parameter.label}
                <input disabled={Boolean(sourceRef)} className="field mt-1" type="number"
                  step={semanticNumericStep(parameter.label, Number(distParams[parameter.key] ?? parameter.default))}
                  value={distParams[parameter.key] ?? parameter.default} onChange={event => {
                    const nextParams = { ...distParams, [parameter.key]: Number(event.target.value) }
                    updateSelectedDataMulti({ dist_params: nextParams,
                      reliability: Math.max(0, Math.min(1, 1 - computeCDF(dist, nextParams, componentMissionTime))) })
                  }} />
              </label>
            ))}
            <label className="text-[11px] text-slate-500">Component mission time <span className="text-slate-400">— blank = system</span>
              <input className="field mt-1" type="number" min="0"
                step={semanticNumericStep('Mission time', componentMissionTime || 1000)}
                value={hasMissionTimeOverride ? String(selectedNode.data.mission_time) : ''}
                placeholder={`System: ${missionTime || 'not set'}`}
                onChange={event => {
                  const raw = event.target.value
                  const time = raw.trim() === '' ? inheritedMissionTime : Number(raw)
                  const reliability = Number.isFinite(time)
                    ? Math.max(0, Math.min(1, 1 - computeCDF(dist, distParams, time)))
                    : selectedNode.data.reliability
                  updateSelectedDataMulti({
                    mission_time: raw.trim() === '' ? undefined : Number(raw), reliability,
                  })
                }} />
              <span className="mt-1 block text-[10px] text-slate-400">
                {hasMissionTimeOverride
                  ? `Using component exposure ${componentMissionTime} at system mission ${missionTime || 'not set'}.`
                  : `Inherited from system mission time: ${missionTime || 'not set'}.`}
              </span>
            </label>
            <div className="flex items-end rounded bg-blue-50 px-2 py-1.5 text-[11px] text-blue-800">
              R(t) = {computedR == null ? '—' : computedR.toFixed(6)}
            </div>
          </div>
        ) : (
          <label className="block text-xs text-slate-600">Mission reliability (0–1)
            <input className="field mt-1" type="number" min="0" max="1" step="0.01"
              value={String(selectedNode.data.reliability ?? 0.9)}
              onChange={event => updateSelectedReliability(event.target.value)} />
          </label>
        )}
        </>}
        <div className="border-t border-slate-100 pt-3">
          <label className="block text-xs text-slate-600">Dependency model
            <select className="field mt-1" value={String(selectedNode.data.ccf_group ?? '') ? 'beta_factor' : 'independent'}
              onChange={event => updateSelectedDataMulti(event.target.value === 'beta_factor'
                ? { ccf_group: 'CCF-1', ccf_beta: 0.1 } : { ccf_group: undefined, ccf_beta: undefined })}>
              <option value="independent">Independent</option>
              <option value="beta_factor">Beta-factor common cause</option>
            </select>
          </label>
          {String(selectedNode.data.ccf_group ?? '') && <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[11px] text-slate-500">CCF group
              <input className="field mt-1" value={String(selectedNode.data.ccf_group ?? '')}
                onChange={event => updateSelectedData('ccf_group', event.target.value)} />
            </label>
            <label className="text-[11px] text-slate-500">Beta
              <input className="field mt-1" type="number" min="0" max="1" step="0.01"
                value={String(selectedNode.data.ccf_beta ?? 0.1)}
                onChange={event => updateSelectedData('ccf_beta', Number(event.target.value))} />
            </label>
          </div>}
        </div>
      </div>
    )
  })() : null

  const votingProperties = selectedNode?.type === 'kofn' ? (() => {
    const memberIds = edges.filter(edge => edge.target === selectedNode.id).map(edge => edge.source)
    const memberNodes = memberIds.map(id => nodes.find(node => node.id === id)).filter(Boolean) as Node[]
    const inputCount = memberIds.length
    const k = Number(selectedNode.data.k ?? 2)
    const successRule = inputCount >= 2 && k === inputCount
      ? 'all'
      : k === 1 ? 'any' : 'threshold'
    return (
      <div className="space-y-3">
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-violet-500">K-out-of-N voting junction</p>
              <p className="font-mono text-xs text-violet-700">{resolvedVotingIds.get(selectedNode.id)}</p>
            </div>
            <button onClick={deleteSelected} className="mini-button !border-rose-200 !text-rose-600">
              <Trash2 size={12} /> Delete
            </button>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-violet-700">
            Connect two or more parallel block or subsystem outcomes. The incoming branch count defines n; set how many must survive as k.
          </p>
        </div>
        <label className="block text-xs text-slate-600">Block type
          <select className="field mt-1" value="kofn"
            onChange={event => convertSelectedNodeType(event.target.value as 'component' | 'kofn')}>
            <option value="component">Reliability block</option>
            <option value="kofn">K-out-of-N voting junction</option>
          </select>
        </label>
        <label className="block text-xs text-slate-600">Label
          <input className="field mt-1" value={String(selectedNode.data.label ?? '')}
            onChange={event => updateSelectedLabel(event.target.value)} />
        </label>
        <label className="block text-xs text-slate-600">Success rule
          <select className="field mt-1" value={successRule}
            onChange={event => {
              const rule = event.target.value
              if (rule === 'any') updateSelectedData('k', 1)
              else if (rule === 'all') updateSelectedData('k', Math.max(1, inputCount))
              else updateSelectedData('k', Math.min(Math.max(2, k), Math.max(2, inputCount - 1)))
            }}>
            <option value="any">Any branch succeeds (1-of-n)</option>
            <option value="threshold">Custom threshold (k-of-n)</option>
            <option value="all">Every branch succeeds (n-of-n)</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-slate-600">Required branches (k)
            <input className="field mt-1" type="number" min="1" max={Math.max(1, inputCount)} step="1"
              value={k} onChange={event => updateSelectedData('k', Math.max(1, Math.floor(Number(event.target.value) || 1)))} />
          </label>
          <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">Incoming branches (n)</p>
            <p className="mt-1 font-mono text-lg font-semibold text-slate-700">{inputCount}</p>
          </div>
        </div>
        {inputCount >= 2 && k >= 1 && k <= inputCount ? (
          <p className="rounded border border-emerald-200 bg-emerald-50 p-2 text-[11px] text-emerald-700">
            The group succeeds when at least {k} of {inputCount} incoming branches survive.
          </p>
        ) : (
          <p className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-700">
            {inputCount < 2
              ? `Connect ${2 - inputCount} more parallel branch${2 - inputCount === 1 ? '' : 'es'}.`
              : `Set k no higher than n = ${inputCount}.`}
          </p>
        )}
        {memberNodes.length > 0 && <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Voting branches</p>
          <div className="space-y-1">{memberNodes.map(member => (
            <button key={member.id} type="button"
              onClick={() => { setSelectedNode(member); setSelectedNodeIds([member.id]) }}
              className="flex w-full items-center justify-between rounded border border-slate-200 px-2 py-1.5 text-left text-[11px] hover:border-violet-300 hover:bg-violet-50">
              <span>{String(member.data.label ?? member.id)}</span>
              <span className="font-mono text-[9px] text-slate-400">
                {resolvedBlockIds.get(member.id) ?? resolvedVotingIds.get(member.id) ?? member.id}
              </span>
            </button>
          ))}</div>
        </div>}
        <p className="text-[10px] leading-4 text-slate-400">
          Any-branch and every-branch presets expose OR- and AND-like success logic; the junction itself is perfect. Add a normal series block after it if voter hardware reliability must be modeled.
        </p>
      </div>
    )
  })() : null

  const annotationProperties = selectedAnnotation ? (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-700">Diagram annotation</p>
        <button onClick={deleteSelected} className="mini-button !border-rose-200 !text-rose-600"><Trash2 size={12} /> Delete</button>
      </div>
      {!selectedAnnotation.data.annotationKind && <>
        <label className="block text-xs text-slate-600">Text
          <textarea className="field mt-1 min-h-24 resize-y" value={String(selectedAnnotation.data.text ?? '')}
            onChange={event => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
              ? { ...node, data: { ...node.data, text: event.target.value } } : node))} />
        </label>
        <label className="block text-xs text-slate-600">Callout target
          <select className="field mt-1" value={String(selectedAnnotation.data.targetNodeId ?? '')}
            onChange={event => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
              ? { ...node, data: { ...node.data, targetNodeId: event.target.value || undefined } } : node))}>
            <option value="">None — standalone note</option>
            {nodes.map(node => <option key={node.id} value={node.id}>{String(node.data.label ?? node.id)}</option>)}
          </select>
        </label>
      </>}
      <div>
        <p className="mb-1 text-xs text-slate-600">Color</p>
        <div className="flex flex-wrap gap-1.5">{Object.entries(RBD_PALETTE).map(([key, palette]) => (
          <button key={key} title={palette.label} aria-label={`${palette.label} annotation color`}
            onClick={() => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
              ? { ...node, data: { ...node.data, color: key } } : node))}
            className={`h-6 w-6 rounded-full border-2 ${String(selectedAnnotation.data.color ?? 'amber') === key ? 'border-slate-800 ring-2 ring-slate-200' : 'border-white'}`}
            style={{ backgroundColor: palette.accent }} />
        ))}</div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {selectedAnnotation.data.annotationKind === 'shape' && (
          <div className="col-span-2">
            <p className="mb-1 text-xs text-slate-600">Shape</p>
            <ShapeAnnotationPalette
              selected={String(selectedAnnotation.data.shape ?? 'rectangle')}
              onSelect={shape => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
                ? { ...node, data: { ...node.data, shape } } : node))} />
          </div>
        )}
        {!selectedAnnotation.data.annotationKind && (
          <label className="text-xs text-slate-600">Shape
            <select className="field mt-1" value={String(selectedAnnotation.data.shape ?? 'rounded')}
              onChange={event => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
                ? { ...node, data: { ...node.data, shape: event.target.value } } : node))}>
              <option value="rounded">Rounded</option><option value="rectangle">Rectangle</option>
              <option value="oval">Oval</option><option value="capsule">Capsule</option>
            </select>
          </label>
        )}
        <label className="text-xs text-slate-600">Opacity
          <select className="field mt-1" value={Number(selectedAnnotation.data.fillOpacity ?? 90)}
            onChange={event => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
              ? { ...node, data: { ...node.data, fillOpacity: Number(event.target.value) } } : node))}>
            {[100, 85, 70, 50, 30, 0].map(value => (
              <option key={value} value={value}>{value === 0 ? '0% · No fill' : `${value}%`}</option>
            ))}
          </select>
        </label>
      </div>
      {selectedAnnotation.data.annotationKind === 'freehand' && (
        <label className="block text-xs text-slate-600">Stroke width
          <select className="field mt-1" value={Number(selectedAnnotation.data.strokeWidth ?? 3)}
            onChange={event => setAnnotations(current => current.map(node => node.id === selectedAnnotation.id
              ? { ...node, data: { ...node.data, strokeWidth: Number(event.target.value) } } : node))}>
            {[1, 2, 3, 5, 8].map(value => <option key={value} value={value}>{value} px</option>)}
          </select>
        </label>
      )}
      <p className="text-[10px] leading-4 text-slate-400">Drag the resize handles on the selected annotation. A callout leader automatically follows its nearest side.</p>
    </div>
  ) : null

  const applySystemStarter = () => {
    const draft = persisted.pendingSystemStarter?.draft as {
      nodes?: { id: string; type: string; data?: Record<string, unknown> }[]
      edges?: { id?: string; source: string; target: string; systemRef?: Record<string, unknown> }[]
    } | undefined
    if (!draft?.nodes?.length) return
    const canonicalRefKey = (data: Record<string, unknown>) => {
      const ref = data.systemRef as { instance_id?: string } | undefined
      return ref?.instance_id ?? ''
    }
    const components: Node[] = draft.nodes.map((item, index) => {
      const projected = { ...(item.data ?? {}) }
      const analysisRef = String(projected.canonicalAnalysisReference ?? '')
      const linkedRbd = analysisRef
        ? transferTargets.find(target => target.id === analysisRef) : undefined
      const linkedSource = analysisRef
        ? ldaFolios.find(source => source.id === analysisRef) : undefined
      if (linkedRbd) Object.assign(projected, {
        linkedAnalysisId: linkedRbd.id, linkedAnalysisName: linkedRbd.name,
        linkedAnalysisMissionTime: linkedRbd.result?.mission_time,
        linkedAnalysisDirty: linkedRbd.dirty,
        reliability: linkedRbd.result?.system_reliability ?? 1,
        requiresReliabilityModel: false,
      })
      if (linkedSource) Object.assign(projected, {
        distribution: linkedSource.dist, dist_params: linkedSource.dist_params,
        ldaSource: linkedSource.id, distributionSource: linkedSource.sourceRef,
        ldaSourceName: `${linkedSource.name} (${linkedSource.moduleLabel})`,
        requiresReliabilityModel: false,
      })
      const existing = nodes.find(node => node.id === item.id
        || (canonicalRefKey(node.data as Record<string, unknown>)
          && canonicalRefKey(node.data as Record<string, unknown>) === canonicalRefKey(projected)))
      const merged = { ...(existing?.data ?? {}), ...projected }
      const computed = componentReliabilityPreview(merged, missionTime)
      const direct = Number(merged.reliability)
      const reliability = computed ?? (Number.isFinite(direct) ? direct : 0.9)
      return {
        id: item.id, type: 'component',
        position: existing?.position
          ?? { x: 210 + (index % 3) * 220, y: 100 + Math.floor(index / 3) * 130 },
        data: {
          ...merged, reliability,
          starterPlaceholder: Boolean(merged.requiresReliabilityModel),
        },
      }
    })
    const nextNodeIds = new Set(['source', 'sink', ...components.map(node => node.id)])
    const retainedNodes = nodes.filter(node =>
      ['source', 'sink'].includes(node.id) || !isCanonicalSystemNode(node))
    retainedNodes.forEach(node => nextNodeIds.add(node.id))
    const nextEdges: Edge[] = [
      ...edges.filter(edge => !edge.data?.systemRef
        && nextNodeIds.has(edge.source) && nextNodeIds.has(edge.target)),
      ...(draft.edges ?? []).map((item, index) => ({
        id: item.id ?? `sd-edge-${index + 1}`, source: item.source, target: item.target,
        type: 'adaptiveOrthogonal',
        data: { systemRef: item.systemRef, candidateSystemInterface: true },
      })),
    ]
    const incoming = new Set(nextEdges.map(item => item.target))
    const outgoing = new Set(nextEdges.map(item => item.source))
    for (const item of components) {
      if (!incoming.has(item.id)) nextEdges.push({ id: `sd-source-${item.id}`, source: 'source', target: item.id, type: 'adaptiveOrthogonal' })
      if (!outgoing.has(item.id)) nextEdges.push({ id: `sd-sink-${item.id}`, source: item.id, target: 'sink', type: 'adaptiveOrthogonal' })
    }
    const terminals = DEFAULT_NODES.map(defaultNode =>
      retainedNodes.find(node => node.id === defaultNode.id) ?? defaultNode)
    const localNodes = retainedNodes.filter(node => !['source', 'sink'].includes(node.id))
    setNodes([...terminals, ...localNodes, ...components])
    setEdges(normalizeRbdEdges(nextEdges)); setResult(null)
    setPersisted(current => ({ ...current, pendingSystemStarter: undefined, result: null }))
    const unresolved = components.filter(node => node.data.requiresReliabilityModel).length
    toast.info(unresolved
      ? `System Definition projection applied. ${unresolved} block(s) still need a reliability model.`
      : 'System Definition projection applied with linked reliability profiles. Review the candidate success topology.')
  }

  const modernView = (
    <div className="flex min-h-0 flex-1 flex-col">
      {lifecycleOpen && <SystemLifecycle key={folios.activeId} analysisId={folios.activeId} value={lifecycle} onClose={() => setLifecycleOpen(false)}
        diagram={{ kind: 'rbd', nodes: materializedNodes.map(n => ({ id: n.id, type: n.type ?? 'component', data: n.data })),
          edges: edges.map(e => ({ id: e.id, source: e.source, target: e.target })), mission_time: Number(missionTime) }}
        onChange={next => { setLifecycle(next); latest.current = { ...latest.current, lifecycle: next }; setPersisted(latest.current) }} />}
      <FolioBar api={folios} />
      <div className="border-b bg-white px-3 py-1"><button onClick={() => setLifecycleOpen(true)} className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900">Lifecycle: renewal, state table and repairable simulation</button></div>
      {persisted.sourceStale && <p role="status" className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Historical result — {persisted.sourceStaleReason} Recalculate to refresh.</p>}
      {persisted.pendingSystemStarter && <div className="flex items-center gap-3 border-b border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
        <span className="font-medium">System Definition starter ready</span>
        <span className="text-blue-600">Reviewable topology; reliability and redundancy are not inferred.</span>
        <button type="button" onClick={applySystemStarter} className="ml-auto rounded border border-blue-300 bg-white px-2 py-1">Apply starter</button>
        <button type="button" onClick={() => setPersisted(current => ({ ...current, pendingSystemStarter: undefined }))} className="rounded border border-blue-200 px-2 py-1">Dismiss</button>
      </div>}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside aria-label="RBD library and setup" className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
          <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-3">
            <div className="mb-3 flex items-center gap-2"><Boxes size={18} className="text-cyan-800" aria-hidden="true" />
              <div><h2 className="text-sm font-semibold text-slate-900">RBD Library</h2><p className="text-xs text-slate-600">Build and reuse system diagrams</p></div>
            </div>
            <div role="tablist" aria-label="RBD library sections" className="flex rounded-lg border border-slate-200 bg-white p-1">
              {LIBRARY_VIEWS.map(view => <button key={view} type="button" role="tab" id={`rbd-library-tab-${view}`}
                data-tab-id={view} aria-selected={libraryView === view} aria-controls={`rbd-library-panel-${view}`}
                tabIndex={libraryView === view ? 0 : -1} onClick={() => setLibraryView(view)}
                onKeyDown={event => handleTabKey(event, { ids: [...LIBRARY_VIEWS], currentId: view, onSelect: id => setLibraryView(id as typeof libraryView) })}
                className={`flex min-h-9 flex-1 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium ${libraryView === view ? 'bg-blue-50 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>
                {view === 'blocks' ? 'Blocks' : <>{'Project analyses'}<span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-700">{folios.folios.length}</span></>}
              </button>)}
            </div>
          </div>
          <div role="tabpanel" id={`rbd-library-panel-${libraryView}`} aria-labelledby={`rbd-library-tab-${libraryView}`}
            className="min-h-0 flex-1 overflow-y-auto p-3">
            {libraryView === 'blocks' ? <div className="space-y-4">
              <section aria-label="Success-path building blocks" className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Add to this diagram</p>
                <button type="button" onClick={addComponent}
                  className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-left hover:border-emerald-400 hover:bg-emerald-50">
                  <span className="rounded-lg border border-emerald-200 bg-white p-2 text-emerald-800"><Component size={20} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-emerald-950">Component block</span><span className="mt-0.5 block text-xs leading-4 text-emerald-900">A component or subsystem on a success path</span></span>
                  <Plus size={15} className="shrink-0 text-emerald-800" aria-hidden="true" />
                </button>
                <button type="button" onClick={addVotingJunction}
                  className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3 text-left hover:border-violet-400 hover:bg-violet-50">
                  <span className="rounded-lg border border-violet-200 bg-white px-2 py-2.5 text-xs font-semibold text-violet-800">K/N</span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-violet-950">K-of-N voting</span><span className="mt-0.5 block text-xs leading-4 text-violet-900">Require K successful parallel branches</span></span>
                  <Plus size={15} className="shrink-0 text-violet-800" aria-hidden="true" />
                </button>
              </section>
              <LibraryPanel mode="reliability" selectedLabel={selectedNode?.type === 'component' ? String(selectedNode.data.label) : null}
                onApply={(item: LibraryItem, value: number) => {
                  if (!selectedNode || selectedNode.type !== 'component') return
                  updateSelectedDataMulti({ reliability: value, linkedTo: item.name, distributionSource: item.sourceRef, ldaSource: item.sourceId, ldaSourceName: item.sourceRef ? item.name : undefined, distribution: item.resolvedSource?.dist, dist_params: item.resolvedSource?.dist_params })
                }} />
            </div> : <RbdAnalysisLibrary analyses={libraryAnalyses} units={units}
              onOpen={openLibraryAnalysis} onCreate={() => openLibraryAnalysis()}
              onInsert={id => {
                const target = transferTargets.find(analysis => analysis.id === id)
                if (target) addAnalysisBlock(target)
              }} />}
          </div>
          <div className="border-t border-slate-100 p-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Analysis setup</p>
            {persisted.conversionProvenance && <div className="mb-2 rounded border border-blue-200 bg-blue-50 p-2 text-[10px] leading-4 text-blue-700">
              Exact snapshot converted from FTA “{persisted.conversionProvenance.sourceAnalysisName}”. Changes are not synchronized.
            </div>}
            <label className="block text-xs text-slate-600">System mission time
              <input className="field mt-1" type="number" min="0" value={missionTime}
                step={semanticNumericStep('Mission time', Number(missionTime) || 1000)} onChange={event => { setMissionTime(event.target.value); invalidateResult() }} />
            </label>
            <label className="mt-2 flex items-center justify-between gap-3 text-xs text-slate-600">
              Show block IDs
              <input type="checkbox" checked={showNodeIds} onChange={event => setShowNodeIds(event.target.checked)} />
            </label>
            <button type="button" onClick={() => setShowValidationIssues(value => !value)}
              className={`mt-3 flex w-full items-center justify-between rounded border px-2 py-1.5 text-[11px] ${
                validation?.valid ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}>
              <span>{validation?.valid ? 'Model ready' : `${validation?.issues.filter(issue => issue.severity === 'error').length ?? '—'} model issue(s)`}</span>
              <AlertTriangle size={12} />
            </button>
            {error && <p className="mt-2 rounded bg-rose-50 p-2 text-[11px] text-rose-700">{error}</p>}
            <button onClick={compute} disabled={loading}
              data-shortcut-primary data-shortcut-label="Analyze RBD"
              title="Analyze RBD (Ctrl/⌘+Enter)"
              className="primary-button mt-3 w-full py-2">
              <Play size={14} /> {loading ? 'Analyzing…' : 'Analyze RBD'}
            </button>
          </div>
        </aside>

        <div {...fullscreen.containerProps}>
        <CanvasErrorBoundary onReset={autoLayout} resetKey={folios.activeId}>
          <div ref={flowWrapperRef} data-rbd-canvas tabIndex={0}
            onPointerDown={event => {
              const target = event.target as HTMLElement
              if (!target.closest('button, input, textarea, select, [contenteditable="true"]')) event.currentTarget.focus()
            }}
            className="relative min-w-0 flex-1 bg-slate-50 focus:outline-hidden">
            <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none" data-export-ignore>
              <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-xs backdrop-blur">
                <CanvasAssetControls getElement={() => flowWrapperRef.current}
                  prepareCapture={() =>
                    fitReactFlowForExport(flowInstanceRef.current)}
                  label="Reliability Block Diagram"
                  group={folios.folios.find(
                    folio => folio.id === folios.activeId)?.name
                    ?? 'RBD Analysis'}
                  analysisName={folios.folios.find(
                    folio => folio.id === folios.activeId)?.name
                    ?? 'RBD Analysis'} />
                <DiagramLayoutMenu value={layoutOptions} onChange={setLayoutOptions} onApply={autoLayout} />
                <button className="flex h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                  onClick={() => copySelected(false)} disabled={!selectedNodeIds.length}><Copy size={12} /> Copy</button>
                <button className="flex h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                  onClick={() => copySelected(true)} disabled={!selectedNodeIds.length}><Scissors size={12} /> Cut</button>
                <button className="flex h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                  onClick={pasteClipboard} disabled={!clipboard}><Clipboard size={12} /> Paste</button>
                <button className="flex h-8 items-center gap-1 rounded border border-amber-300 bg-white px-2 text-[10px] font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-35"
                  onClick={mirrorSelected} disabled={selectedNode?.type !== 'component' || isCanonicalSystemNode(selectedNode) || selectedNodeIds.length !== 1}
                  title="Add another occurrence of the same logical component (Ctrl/Cmd+Shift+M)"><Repeat2 size={12} /> Mirror</button>
                <DropdownDetails className="group relative">
                  <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded border border-amber-300 bg-white px-2 text-[10px] font-medium text-amber-800 hover:bg-amber-50 marker:hidden">
                    <MessageSquarePlus size={12} /> Annotate
                  </summary>
                  <div className="absolute left-0 top-9 z-30 w-48 space-y-1 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
                    <button onClick={() => addAnnotation()}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-slate-700 hover:bg-slate-50">
                      <MessageSquarePlus size={11} /> Add text note
                    </button>
                    <button disabled={!selectedNode} onClick={() => selectedNode && addAnnotation(selectedNode.id)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-35">
                      <MessageSquarePlus size={11} /> Call out selected block
                    </button>
                    <div className="rounded px-2 py-1">
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-medium text-slate-600">
                        <Shapes size={11} /> Shape
                      </p>
                      <ShapeAnnotationPalette label="Add shape annotation"
                        onSelect={shape => addShapeAnnotation(shape)} />
                    </div>
                    <button onClick={() => setPencilMode('smooth')}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-slate-700 hover:bg-slate-50">
                      <Pencil size={11} /> Pencil
                    </button>
                  </div>
                </DropdownDetails>
                <button onClick={() => setSnapToGrid(value => !value)} aria-pressed={snapToGrid}
                  className={`flex h-8 items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-medium ${
                    snapToGrid
                      ? 'border-blue-400 bg-blue-50 text-blue-700'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                  title="Snap moved nodes to the 20-unit diagram grid"><Magnet size={12} /> Snap</button>
                <label className="flex h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] text-slate-500"
                  title="Connection line style">
                  Connectors
                  <select aria-label="Connector style" className="bg-transparent font-medium text-slate-700 outline-hidden"
                    value={connectorStyle} onChange={event => setConnectorStyle(event.target.value as typeof connectorStyle)}>
                    <option value="smoothstep">Orthogonal</option><option value="bezier">Curved</option><option value="straight">Straight</option>
                  </select>
                </label>
                <button className="flex h-8 items-center gap-1 rounded border border-rose-200 bg-white px-2 text-[10px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-35"
                  onClick={deleteSelected}
                  disabled={!hasRemovableSelection}>
                  <Trash2 size={12} /> Delete
                </button>
              </div>
              <div className="pointer-events-auto flex items-center gap-1 rounded-lg bg-white/90 p-1 shadow-xs backdrop-blur">
                <button className="flex h-8 items-center gap-1 rounded border border-blue-300 bg-blue-50 px-2 text-[10px] font-medium text-blue-700 hover:bg-blue-100"
                  onClick={() => void beginFTAConversion()} title="Create an exact Fault Tree Analysis snapshot from this RBD">
                  <ArrowRightLeft size={12} /> Convert to FTA
                </button>
                <ExportDiagramButton getElement={() => flowWrapperRef.current} baseName="rbd"
                  prepareExport={() => fitReactFlowForExport(flowInstanceRef.current)}
                  buttonClassName="flex h-8 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[10px] font-medium text-slate-700 hover:bg-slate-50" />
                <DiagramFullscreenButton controls={fullscreen} />
              </div>
            </div>
            {pencilMode && (
              <PencilCanvasOverlay mode={pencilMode}
                color={RBD_PALETTE.blue.accent}
                toFlowPosition={point => flowInstanceRef.current?.screenToFlowPosition(
                  point,
                  { snapToGrid: false },
                ) ?? point}
                onComplete={completePencilAnnotation}
                onCancel={() => setPencilMode(null)} />
            )}
            <ReactFlow elevateEdgesOnSelect={false}
              key={`rbd-flow-${folios.activeId}`}
              nodes={displayNodes} edges={displayEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
              onInit={instance => {
                flowInstanceRef.current = instance
                if (persisted.autoFitOnOpen) {
                  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
                    void instance.fitView({ padding: diagramFitPadding(0.18), maxZoom: 1.15, duration: 450 })
                  }))
                }
              }}
              onNodesChange={onNodesChangeWrapped}
              onEdgesChange={onEdgesChangeWrapped}
              onConnect={onConnect}
              connectionLineStyle={{ stroke: '#2563eb', strokeWidth: 2.25 }}
              onNodeClick={onNodeClick}
              onPaneClick={onPaneClick}
              onSelectionChange={onSelectionChange}
              fitView snapToGrid={snapToGrid} snapGrid={RBD_SNAP_GRID} selectionOnDrag multiSelectionKeyCode="Shift"
              deleteKeyCode={null}>
              {snapToGrid && <Background variant={BackgroundVariant.Dots} color="#94a3b8" gap={20} size={1.2} />}
              {!snapToGrid && <Background color="#e2e8f0" gap={24} />}
              <Controls />
              <MiniMap pannable zoomable nodeColor={node => node.type === 'component'
                ? (RBD_PALETTE[String(node.data.diagramColor ?? 'emerald')] ?? RBD_PALETTE.emerald).accent
                : node.type === 'kofn' ? '#8b5cf6' : '#475569'} />
            </ReactFlow>
            {showValidationIssues && validation && (
              <div className="absolute bottom-4 left-4 z-20 max-h-64 w-[min(30rem,calc(100%-2rem))] overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 shadow-xl" data-export-ignore>
                <div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold text-slate-700">Model diagnostics</p>
                  <button className="text-xs text-slate-400 hover:text-slate-700" onClick={() => setShowValidationIssues(false)}>Close</button></div>
                <div className="space-y-1.5">{validation.issues.length ? validation.issues.map((issue, index) => (
                  <button key={`${issue.code}-${index}`} className={`block w-full rounded border px-2 py-1.5 text-left text-[11px] ${issue.severity === 'error' ? 'border-rose-100 bg-rose-50 text-rose-700' : 'border-amber-100 bg-amber-50 text-amber-700'}`}
                    onClick={() => {
                      if (!issue.node_id) return
                      setActivePathIndex(null); setHighlightedNodeIds([issue.node_id]); flowInstanceRef.current?.fitView({ nodes: [{ id: issue.node_id }], padding: diagramFitPadding(0.8), duration: 300 })
                    }}><span className="font-semibold">{issue.code.replace(/_/g, ' ')}</span> — {issue.message}</button>
                )) : <p className="text-[11px] text-emerald-700">No model issues detected.</p>}</div>
              </div>
            )}
          </div>
        </CanvasErrorBoundary>

        {(selectedNode || selectedAnnotation || result) && (
          <aside ref={resultsRef} className="flex w-[25rem] shrink-0 flex-col border-l border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
              <div className="flex rounded-md bg-slate-100 p-0.5">
                <button className={`rounded px-3 py-1 text-xs ${rightPaneMode === 'properties' ? 'bg-white font-medium text-slate-800 shadow-xs' : 'text-slate-500'}`}
                  disabled={!selectedNode && !selectedAnnotation} onClick={() => setRightPaneMode('properties')}>Properties</button>
                <button className={`rounded px-3 py-1 text-xs ${rightPaneMode === 'results' ? 'bg-white font-medium text-slate-800 shadow-xs' : 'text-slate-500'}`}
                  disabled={!result} onClick={() => setRightPaneMode('results')}>Results</button>
              </div>
              {rightPaneMode === 'results' && result && <ExportResultsButton getElement={() => resultsRef.current} baseName="system-reliability" />}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {rightPaneMode === 'properties' ? (componentProperties ?? votingProperties ?? annotationProperties ?? (
                <div className="rounded bg-slate-50 p-3 text-xs text-slate-500">Source and sink terminals define success-flow boundaries and cannot be deleted.</div>
              )) : result && (
                <div>
                  <div className="mb-3 grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-blue-50 p-3"><p className="text-[10px] uppercase tracking-wide text-blue-500">System reliability</p><p className="text-xl font-bold text-blue-800">{(result.system_reliability * 100).toFixed(4)}%</p></div>
                    <div className="rounded-lg bg-rose-50 p-3"><p className="text-[10px] uppercase tracking-wide text-rose-500">Unreliability</p><p className="text-xl font-bold text-rose-800">{(result.system_unreliability * 100).toFixed(4)}%</p></div>
                  </div>
                  <div className="mb-3 flex flex-wrap gap-1 border-b border-slate-100 pb-2">
                    {(['overview', 'curve', 'paths', 'importance', 'formulas', 'method'] as const).map(tab => (
                      <button key={tab} onClick={() => setResultTab(tab)} className={`rounded px-2 py-1 text-[10px] capitalize ${resultTab === tab ? 'bg-blue-100 font-semibold text-blue-700' : 'text-slate-500 hover:bg-slate-50'}`}>{tab}</button>
                    ))}
                  </div>
                  {resultTab === 'overview' && <div className="space-y-3 text-xs">
                    {result.mission_time != null && <div className="rounded border border-slate-200 p-2"><span className="text-slate-500">Evaluated at </span><span className="font-mono font-semibold">t = {result.mission_time}</span></div>}
                    {result.restricted_mean_survival_time != null && <div className="rounded border border-slate-200 p-2"><span className="text-slate-500">Restricted mean survival time </span><span className="font-mono font-semibold">{result.restricted_mean_survival_time.toFixed(4)}</span></div>}
                    <div><p className="mb-1 font-semibold text-slate-700">Block reliabilities</p>{result.components.map(component => (
                      <button key={component.id} className="flex w-full justify-between rounded px-2 py-1 text-left hover:bg-amber-50" onClick={() => { setActivePathIndex(null); setHighlightedNodeIds([component.id]) }}>
                        <span>{component.label}</span><span className="font-mono text-slate-500">{component.reliability.toFixed(6)}</span>
                      </button>
                    ))}</div>
                    {Boolean(result.voting_groups?.length) && <div>
                      <p className="mb-1 font-semibold text-slate-700">Voting groups</p>
                      {result.voting_groups?.map(group => (
                        <button key={group.id} type="button"
                          onClick={() => { setActivePathIndex(null); setHighlightedNodeIds([...group.member_ids, group.id]) }}
                          className="block w-full rounded border border-violet-100 bg-violet-50 px-2 py-2 text-left hover:border-violet-300">
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-medium text-violet-800">{group.label}</span>
                            <span className="font-mono font-semibold text-violet-700">{group.k}-of-{group.n}</span>
                          </span>
                          <span className="mt-1 block text-[10px] text-violet-600">{group.member_labels.join(', ')}</span>
                        </button>
                      ))}
                    </div>}
                    {result.warnings?.map(warning => <p key={warning} className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-800">{warning}</p>)}
                  </div>}
                  {resultTab === 'curve' && <div>
                    {result.time_curve?.length ? <div className="h-80 rounded border border-slate-200">
                      <Plot data={[{ x: result.time_curve.map(point => point.time), y: result.time_curve.map(point => point.reliability), type: 'scatter', mode: 'lines', name: 'System reliability', line: { color: '#2563eb', width: 3 } }]}
                        layout={{ margin: { t: 25, r: 20, b: 50, l: 55 }, hovermode: 'x unified', xaxis: { title: { text: 'Mission time' }, gridcolor: '#e2e8f0' }, yaxis: { title: { text: 'Reliability' }, range: [0, 1.02], gridcolor: '#e2e8f0' }, showlegend: false }}
                        config={{ responsive: true, scrollZoom: true }} style={{ width: '100%', height: '100%' }} useResizeHandler />
                    </div> : <p className="rounded bg-slate-50 p-3 text-xs text-slate-500">{result.time_curve_unavailable_reason}</p>}
                  </div>}
                  {resultTab === 'paths' && <div className="space-y-1.5">
                    {result.path_sets_truncated && <p className="rounded bg-amber-50 p-2 text-[10px] text-amber-700">Showing the first {result.display_path_limit?.toLocaleString()} paths. Probability remains exact.</p>}
                    {result.path_sets.map((path, index) => <button key={index} className={`block w-full rounded border px-2 py-2 text-left text-xs ${activePathIndex === index ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-200' : 'border-slate-200 hover:border-amber-300 hover:bg-amber-50'}`}
                      onClick={() => {
                        if (activePathIndex === index) {
                          setActivePathIndex(null); setHighlightedNodeIds([]); return
                        }
                        const nodeIds = result.path_node_ids?.[index]
                          ?? nodes.filter(node => path.includes(String(node.data.label))).map(node => node.id)
                        setActivePathIndex(index); setHighlightedNodeIds(nodeIds)
                      }}>
                      <span className="mr-2 font-mono text-[10px] text-slate-400">P{index + 1}</span>{path.join(' → ')}
                    </button>)}
                  </div>}
                  {resultTab === 'importance' && <div className="overflow-x-auto"><table className="w-full text-[10px]"><thead><tr className="border-b text-slate-500"><th className="py-1 text-left">Variable</th><th className="text-right">Birnbaum</th><th className="text-right">Criticality</th><th className="text-right">RAW</th><th className="text-right">RRW</th></tr></thead><tbody>{result.importance?.map(item => (
                    <tr key={item.id} className="cursor-pointer border-b border-slate-100 hover:bg-amber-50" onClick={() => { if (item.kind !== 'common_cause_survival') { setActivePathIndex(null); setHighlightedNodeIds(item.node_ids ?? [item.id]) } }}><td className="py-1.5">{item.label}{Number(item.occurrences ?? 1) > 1 ? ` ×${item.occurrences}` : ''}</td><td className="text-right font-mono">{item.Birnbaum.toFixed(4)}</td><td className="text-right font-mono">{item.Criticality?.toFixed(4) ?? '—'}</td><td className="text-right font-mono">{item.RAW?.toFixed(2) ?? '—'}</td><td className="text-right font-mono">{item.RRW_unbounded ? '∞' : item.RRW?.toFixed(2) ?? '—'}</td></tr>
                  ))}</tbody></table></div>}
                  {resultTab === 'formulas' && <div className="space-y-3">{result.formulas?.map(formula => <div key={formula.label} className="rounded border border-slate-200 p-3"><p className="mb-2 text-xs font-semibold text-slate-700">{formula.label}</p><div className="overflow-x-auto rounded bg-slate-50 p-2 text-center"><Latex block>{formula.latex}</Latex></div><p className="mt-2 text-[11px] text-slate-500">{formula.description}</p></div>)}</div>}
                  {resultTab === 'method' && <div className="space-y-3 text-xs text-slate-600">
                    <div className="rounded border border-blue-100 bg-blue-50 p-3"><p className="font-semibold text-blue-800">Exact network evaluation</p><p className="mt-1 text-[11px] leading-4">{result.computation?.engine ?? 'ROBDD'} evaluated {result.computation?.states_evaluated.toLocaleString() ?? '—'} reduced states. Displayed paths are explanatory and are not used to compute probability.</p></div>
                    <div><p className="font-semibold text-slate-700">Dependency model</p><p className="mt-1 text-[11px] leading-4">{result.dependency_model?.assumption}</p></div>
                    {result.assumptions?.map(assumption => <p key={assumption} className="rounded bg-slate-50 p-2 text-[11px]">{assumption}</p>)}
                  </div>}
                </div>
              )}
            </div>
          </aside>
        )}
        </div>
      </div>
    </div>
  )

  const conversionDialog = <SystemConversionDialog
    open={conversionOpen} loading={conversionLoading}
    sourceLabel="RBD" targetLabel="Fault Tree"
    targetName={conversionName} report={conversionReport}
    onTargetNameChange={setConversionName}
    onClose={() => setConversionOpen(false)} onCreate={createConvertedFTA}
  />

  return <>{modernView}{conversionDialog}</>
}
