'use client'

import { Component, Suspense, useRef, useEffect, useState, type ReactNode } from 'react'
import Image from 'next/image'
import { Tooltip } from '@radix-ui/themes'
import { ArrowsClockwise as ArrowsClockwiseIcon, CaretDown as CaretDownIcon, CaretUp as CaretUpIcon } from '@phosphor-icons/react'
import { Canvas } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import { useProgress } from '@react-three/drei'
import { SplatRenderer } from '../modules/splat/SplatRenderer'
import { EnvironmentMap } from '../modules/environment/EnvironmentMap'
import { WorldCollider } from '../modules/collider/WorldCollider'
import { WorldProps } from '../modules/collider/WorldProps'
import { GroundPlane } from '../modules/collider/GroundPlane'
import { CharacterController, type CharacterControllerHandle } from '../modules/character/CharacterController'
import { FlyController, type FlyControllerHandle } from '../modules/character/FlyController'
import { ObjectGrid } from '../modules/scene/ObjectGrid'
import { PlacementEditorOverlay, PlacementEditorScene, usePlacementEditor } from '../modules/scene/PlacementEditor'
import { PropExtractorOverlay, PropExtractorScene, usePropExtraction } from '../modules/scene/PropExtractor'
import { ScreenshotButton, ScreenshotCapture, useScreenshot } from '../modules/capture/Screenshot'
import { Minimap, MinimapTracker, useMinimapPose } from '../modules/minimap/Minimap'
import { OriginHelper } from '../modules/scene/OriginHelper'
import { AudioManager } from '../modules/audio/AudioManager'
import { PostProcessing } from '../modules/postprocessing/PostProcessing'
import { DEFAULT_SHADOW_CATCHER_COLOR, DEFAULT_SHADOW_CATCHER_OPACITY, shadowCatcherColor, shadowCatcherOpacity } from '../modules/scene/shadows'
import { getSplatUrl } from '../utils/worldLoader'
import { useDebugStore } from '../store/debug'
import { WorldRenderMode, ObjectRenderMode, ViewerQuality, type Vec3Tuple, type World, type WorldHoverPreview, type WorldObjectAsset, type WorldSceneProject } from '../types/world'
import { AppButton } from './AppButton'
import { chrome } from './AppChrome'

type CharHandle = CharacterControllerHandle | FlyControllerHandle
const DEFAULT_ENVIRONMENT_URL = '/hdri.jpg'
const DEFAULT_WORLD_SEMANTICS = {
  metric_scale_factor: 1,
  ground_plane_offset: 0,
  flip_y: true,
  rotation_x: undefined as number | undefined,
}

function sunPositionFromRotation(rotation: Vec3Tuple): Vec3Tuple {
  let x = 0
  let y = 10
  let z = 0
  const [rx, ry, rz] = rotation
  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  const cy = Math.cos(ry)
  const sy = Math.sin(ry)
  const cz = Math.cos(rz)
  const sz = Math.sin(rz)

  ;[y, z] = [y * cx - z * sx, y * sx + z * cx]
  ;[x, z] = [x * cy + z * sy, -x * sy + z * cy]
  ;[x, y] = [x * cz - y * sz, x * sz + y * cz]

  return [x, y, z]
}

interface OptionalAssetBoundaryProps {
  label: string
  resetKey: string
  fallback?: ReactNode
  children: ReactNode
}

interface OptionalAssetBoundaryState {
  hasError: boolean
}

class OptionalAssetBoundary extends Component<OptionalAssetBoundaryProps, OptionalAssetBoundaryState> {
  state: OptionalAssetBoundaryState = { hasError: false }

  static getDerivedStateFromError(): OptionalAssetBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    console.warn(`Skipping optional world asset "${this.props.label}" because it failed to load.`, error)
  }

  componentDidUpdate(prevProps: OptionalAssetBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (this.state.hasError) return this.props.fallback ?? null
    return this.props.children
  }
}

function GrayEnvironmentFallback() {
  return (
    <>
      <color attach="background" args={['#6b7280']} />
      <ambientLight color="#ffffff" intensity={0.9} />
    </>
  )
}

function DefaultEnvironment({ intensity }: { intensity: number }) {
  return (
    <OptionalAssetBoundary label={DEFAULT_ENVIRONMENT_URL} resetKey={DEFAULT_ENVIRONMENT_URL} fallback={<GrayEnvironmentFallback />}>
      <Suspense fallback={null}>
        <EnvironmentMap panoUrl={DEFAULT_ENVIRONMENT_URL} intensity={intensity} />
      </Suspense>
    </OptionalAssetBoundary>
  )
}

export interface WorldViewerProps {
  world?: World
  slug: string
  sourceImageUrl?: string
  hoveredWorldPreview?: WorldHoverPreview | null
  objectAssets: WorldObjectAsset[]
  allObjectAssets: WorldObjectAsset[]
  worldSfxUrls: string[]
  sceneProject?: WorldSceneProject
  sceneProjectReady?: boolean
  /** The world has a scene.json that will not parse; do not write over it. */
  sceneProjectBroken?: boolean
  hoveredObjectAssetId?: string | null
  hoveredObjectInstanceId?: string | null
  editing?: boolean
  uiVisible?: boolean
  onObjectHover?: (asset: WorldObjectAsset, hovering: boolean, instanceId?: string) => void
  onSceneProjectSaved?: (project: WorldSceneProject) => void
  onRefreshWorlds?: () => void
  refreshingWorlds?: boolean
  onCanvasReady?: () => void
  onSceneProgress?: (progress: number) => void
  onSceneReady?: () => void
  onSceneError?: (error: unknown) => void
  onAssetStreamChange?: (state: AssetStreamState) => void
}

export interface AssetStreamState {
  active: boolean
  progress: number
  loaded: number
  total: number
  item: string
}

export function WorldViewer({
  world: desiredWorld,
  slug: desiredSlug,
  sourceImageUrl,
  hoveredWorldPreview,
  objectAssets: desiredObjectAssets,
  allObjectAssets,
  worldSfxUrls,
  sceneProject,
  sceneProjectReady = true,
  sceneProjectBroken = false,
  hoveredObjectAssetId,
  hoveredObjectInstanceId,
  editing = false,
  uiVisible = true,
  onObjectHover,
  onSceneProjectSaved,
  onRefreshWorlds,
  refreshingWorlds = false,
  onCanvasReady,
  onSceneProgress,
  onSceneReady,
  onSceneError,
  onAssetStreamChange,
}: WorldViewerProps) {
  const charRef = useRef<CharHandle>(null)
  const worldRenderMode = useDebugStore((s) => s.worldRenderMode)
  const objectRenderMode = useDebugStore((s) => s.objectRenderMode)
  const viewerQuality = useDebugStore((s) => s.viewerQuality)
  const controllerMode = useDebugStore((s) => s.controllerMode)
  const setControllerMode = useDebugStore((s) => s.setControllerMode)
  const controllerResetToken = useDebugStore((s) => s.controllerResetToken)
  const environmentIntensity = useDebugStore((s) => s.environmentIntensity)
  const sunIntensity = useDebugStore((s) => s.sunIntensity)
  const sunColor = useDebugStore((s) => s.sunColor)
  const [sourceThumbnailCollapsed, setSourceThumbnailCollapsed] = useState(false)
  const assetStreamActive = useProgress((state) => state.active)
  const assetStreamProgress = useProgress((state) => state.progress)
  const assetStreamLoaded = useProgress((state) => state.loaded)
  const assetStreamTotal = useProgress((state) => state.total)
  const assetStreamItem = useProgress((state) => state.item)
  const colliderUrl = desiredWorld?.assets.mesh.collider_mesh_url.startsWith('/worlds/')
    ? desiredWorld.assets.mesh.collider_mesh_url
    : ''
  const panoUrl = desiredWorld?.assets.imagery.pano_url.startsWith('/worlds/')
    ? desiredWorld.assets.imagery.pano_url
    : ''
  const worldProps = desiredWorld?.assets.props?.url.startsWith('/worlds/')
    ? desiredWorld.assets.props
    : undefined

  useEffect(() => {
    charRef.current?.reset()
  }, [desiredSlug])

  useEffect(() => {
    if (controllerResetToken > 0) charRef.current?.reset()
  }, [controllerResetToken])

  useEffect(() => {
    onAssetStreamChange?.({
      active: assetStreamActive,
      progress: Number.isFinite(assetStreamProgress) ? Math.round(assetStreamProgress) : 0,
      loaded: assetStreamLoaded,
      total: assetStreamTotal,
      item: assetStreamItem,
    })
  }, [
    assetStreamActive,
    assetStreamItem,
    assetStreamLoaded,
    assetStreamProgress,
    assetStreamTotal,
    onAssetStreamChange,
  ])

  const splatUrl = desiredWorld ? getSplatUrl(desiredWorld, viewerQuality) : ''
  const { ground_plane_offset, flip_y, rotation_x, metric_scale_factor } = desiredWorld?.assets.splats.semantics_metadata ?? DEFAULT_WORLD_SEMANTICS
  const flipY = flip_y ?? true
  const baseMetricScaleFactor = metric_scale_factor ?? 1
  const baseGroundPlaneOffset = ground_plane_offset ?? 0
  const isHighQuality = viewerQuality === ViewerQuality.High
  const showScene = worldRenderMode !== WorldRenderMode.ObjectOnly
  const showSplat = showScene && objectRenderMode === ObjectRenderMode.Lit
  const showObjects = worldRenderMode !== WorldRenderMode.SplatOnly
  const placementEditor = usePlacementEditor({
    slug: desiredSlug,
    objects: desiredObjectAssets,
    allObjectAssets,
    sceneProject,
    baseMetricScaleFactor,
    baseGroundPlaneOffset,
    sceneProjectReady,
    sceneProjectBroken,
    editing,
    hoveredObjectAssetId,
    hoveredObjectInstanceId,
    onObjectHover,
    onProjectSaved: onSceneProjectSaved,
  })
  const propExtraction = usePropExtraction({
    slug: desiredSlug,
    onExtracted: onRefreshWorlds,
  })
  const screenshot = useScreenshot(desiredWorld?.display_name || desiredSlug)
  const minimapPose = useMinimapPose()
  const walkable = desiredWorld?.assets.walkable?.url.startsWith('/worlds/')
    ? desiredWorld.assets.walkable
    : undefined
  const activeSceneSun = editing ? placementEditor.sun : sceneProject?.sun
  const activeSunIntensity = activeSceneSun?.intensity ?? sunIntensity
  const activeEnvironmentIntensity = activeSceneSun?.environmentIntensity ?? environmentIntensity
  const activeSunPosition = sunPositionFromRotation(activeSceneSun?.rotation ?? [0, 0, 0])
  const activeMetricScaleFactor = editing ? placementEditor.metricScaleFactor : sceneProject?.metricScaleFactor ?? baseMetricScaleFactor
  const defaultGroundPlaneOffset = baseGroundPlaneOffset * (activeMetricScaleFactor / baseMetricScaleFactor)
  const activeGroundPlaneOffset = editing
    ? placementEditor.groundPlaneOffset
    : sceneProject?.groundPlaneOffset ?? defaultGroundPlaneOffset
  const sceneGroundPlaneColliderEnabled = editing
    ? placementEditor.groundPlaneColliderEnabled
    : sceneProject?.groundPlaneColliderEnabled ?? true
  const activeGroundPlaneColliderEnabled = worldRenderMode === WorldRenderMode.ObjectOnly
    ? true
    : sceneGroundPlaneColliderEnabled
  const sceneShadowCatcherOpacity = editing ? placementEditor.shadowCatcherOpacity : sceneProject?.shadowCatcherOpacity
  const activeShadowCatcherOpacity = shadowCatcherOpacity(sceneShadowCatcherOpacity ?? DEFAULT_SHADOW_CATCHER_OPACITY)
  const sceneShadowCatcherColor = editing ? placementEditor.shadowCatcherColor : sceneProject?.shadowCatcherColor
  const activeShadowCatcherColor = shadowCatcherColor(sceneShadowCatcherColor ?? DEFAULT_SHADOW_CATCHER_COLOR)
  const objectPlacements = sceneProject?.instances ?? placementEditor.instances
  const objectPhysicsAssets = sceneProject?.instances.length ? allObjectAssets : desiredObjectAssets
  const activeControllerMode = editing ? 'fly' : controllerMode

  useEffect(() => {
    if (!editing && sceneProject?.defaultController) {
      setControllerMode(sceneProject.defaultController)
    }
  }, [desiredSlug, editing, sceneProject?.defaultController, setControllerMode])
  const hoveredObjectAsset = hoveredObjectAssetId
    ? allObjectAssets.find((asset) => asset.assetId === hoveredObjectAssetId)
      ?? desiredObjectAssets.find((asset) => asset.assetId === hoveredObjectAssetId)
    : undefined
  const activePreviewImageUrl = hoveredObjectAsset?.referenceImageUrl
    ?? hoveredObjectAsset?.thumbnailUrl
    ?? hoveredWorldPreview?.imageUrl
    ?? sourceImageUrl
  const activePreviewAlt = hoveredObjectAsset
    ? `${hoveredObjectAsset.name} reference image`
    : hoveredWorldPreview?.imageUrl
      ? hoveredWorldPreview.alt
      : 'Original source'
  return (
    <>
      <Canvas
        camera={{ fov: 75, near: 0.1, far: 1000 }}
        className="w-full h-full"
        gl={{ antialias: false }}
        shadows={isHighQuality}
        onCreated={() => {
          onCanvasReady?.()
          if (!splatUrl) onSceneReady?.()
        }}
      >
        <Suspense fallback={null}>
          <AudioManager urls={worldSfxUrls} />
          <Physics key={`${desiredSlug}:${controllerResetToken}`} gravity={[0, -9.81, 0]}>
            {activeControllerMode === 'fly' ? (
              <FlyController
                ref={charRef as React.RefObject<FlyControllerHandle>}
                preserveCameraOnMount={editing}
                spawnPoint={sceneProject?.spawnPoint}
                initialPosition={sceneProject?.spawnPosition}
                initialYaw={sceneProject?.spawnYaw}
                initialPitch={sceneProject?.spawnPitch}
              />
            ) : (
              <CharacterController
                ref={charRef as React.RefObject<CharacterControllerHandle>}
                spawnPoint={sceneProject?.spawnPoint}
                initialYaw={sceneProject?.spawnYaw}
                initialPitch={sceneProject?.spawnPitch}
              />
            )}
            {showScene && colliderUrl && (
              <OptionalAssetBoundary label={colliderUrl} resetKey={colliderUrl}>
                <Suspense fallback={null}>
                  <WorldCollider
                    url={colliderUrl}
                    flipY={flipY}
                    rotationX={rotation_x}
                    groundPlaneOffset={activeGroundPlaneOffset}
                    metricScaleFactor={activeMetricScaleFactor}
                    shadowOpacity={activeShadowCatcherOpacity}
                    shadowColor={activeShadowCatcherColor}
                  />
                </Suspense>
              </OptionalAssetBoundary>
            )}
            {showScene && worldProps && (
              <OptionalAssetBoundary label={worldProps.url} resetKey={worldProps.url}>
                <Suspense fallback={null}>
                  <WorldProps
                    data={worldProps}
                    flipY={flipY}
                    rotationX={rotation_x}
                    groundPlaneOffset={activeGroundPlaneOffset}
                    metricScaleFactor={activeMetricScaleFactor}
                    renderMode={objectRenderMode}
                    shadowOpacity={activeShadowCatcherOpacity}
                    shadowColor={activeShadowCatcherColor}
                  />
                </Suspense>
              </OptionalAssetBoundary>
            )}
            {showObjects && !editing && (
              <Suspense fallback={null}>
                <ObjectGrid
                  objects={objectPhysicsAssets}
                  placements={objectPlacements}
                />
              </Suspense>
            )}
            {showObjects && editing && (
              <Suspense fallback={null}>
                <PlacementEditorScene controller={placementEditor} renderMode={objectRenderMode} />
              </Suspense>
            )}
            <GroundPlane
              groundColliderEnabled={activeGroundPlaneColliderEnabled}
            />
          </Physics>
          {splatUrl && (
            <OptionalAssetBoundary label={splatUrl} resetKey={splatUrl}>
              <SplatRenderer
                url={splatUrl}
                visible={showSplat}
                groundPlaneOffset={activeGroundPlaneOffset}
                flipY={flipY}
                rotationX={rotation_x}
                metricScaleFactor={activeMetricScaleFactor}
                onProgress={onSceneProgress}
                onReady={onSceneReady}
                onError={onSceneError}
              />
            </OptionalAssetBoundary>
          )}
          <directionalLight
            castShadow={isHighQuality && activeSunIntensity > 0}
            color={sunColor}
            intensity={activeSunIntensity}
            position={activeSunPosition}
            shadow-mapSize={[2048, 2048]}
            shadow-bias={-0.0001}
            shadow-normalBias={0.02}
            shadow-camera-near={0.5}
            shadow-camera-far={30}
            shadow-camera-left={-20}
            shadow-camera-right={20}
            shadow-camera-top={20}
            shadow-camera-bottom={-20}
          />
          {panoUrl && (
            <OptionalAssetBoundary label={panoUrl} resetKey={panoUrl} fallback={<DefaultEnvironment intensity={activeEnvironmentIntensity} />}>
              <Suspense fallback={null}>
                <EnvironmentMap panoUrl={panoUrl} intensity={activeEnvironmentIntensity} />
              </Suspense>
            </OptionalAssetBoundary>
          )}
          {!panoUrl && <DefaultEnvironment intensity={activeEnvironmentIntensity} />}
          <OriginHelper />
          <PropExtractorScene controller={propExtraction} />
          <ScreenshotCapture controller={screenshot} />
          {walkable && <MinimapTracker poseRef={minimapPose} />}
          {isHighQuality && <PostProcessing />}
        </Suspense>
      </Canvas>
      {/* Top right, not tucked into the source-image panel: that panel is
          desktop-only, and a screenshot is exactly what a phone wants. */}
      {uiVisible && (
        <div className={`${chrome.enter} fixed right-2 top-2 z-30`}>
          <ScreenshotButton controller={screenshot} className="pointer-events-auto" />
        </div>
      )}
      {/* Left of the source-image panel, which sits in the same corner. */}
      {uiVisible && !editing && walkable && (
        <Minimap data={walkable} poseRef={minimapPose} metricScaleFactor={activeMetricScaleFactor}
          sceneChanged={objectPlacements.length > 0 || Math.abs(activeGroundPlaneOffset - defaultGroundPlaneOffset) > 1e-4} />
      )}
      {uiVisible && (
        <SourceImageControls
          activeSourceImageUrl={activePreviewImageUrl}
          previewAlt={activePreviewAlt}
          thumbnailCollapsed={sourceThumbnailCollapsed}
          refreshingWorlds={refreshingWorlds}
          onRefreshWorlds={onRefreshWorlds}
          onThumbnailCollapseToggle={() => setSourceThumbnailCollapsed((collapsed) => !collapsed)}
        />
      )}
      {/* Freeing an object needs the room's own gaussians, which only the
          local pipeline has -- and only outside the placement editor, whose
          clicks already mean something else. */}
      {!editing && uiVisible && colliderUrl && <PropExtractorOverlay controller={propExtraction} />}
      {editing && uiVisible && <PlacementEditorOverlay controller={placementEditor} />}
    </>
  )
}

function SourceImageControls({
  activeSourceImageUrl,
  previewAlt,
  thumbnailCollapsed,
  refreshingWorlds,
  onRefreshWorlds,
  onThumbnailCollapseToggle,
}: {
  activeSourceImageUrl?: string
  previewAlt: string
  thumbnailCollapsed: boolean
  refreshingWorlds: boolean
  onRefreshWorlds?: () => void
  onThumbnailCollapseToggle: () => void
}) {
  if (!activeSourceImageUrl) return null

  return (
    <div className={`pointer-events-none fixed bottom-2 right-2 z-30 hidden md:block ${chrome.enter}`}>
      {activeSourceImageUrl ? (
        thumbnailCollapsed ? (
          <div className="flex items-center gap-1">
            {onRefreshWorlds && (
              <RefreshWorldsButton
                refreshing={refreshingWorlds}
                onRefresh={onRefreshWorlds}
                className="pointer-events-auto"
              />
            )}
            <SourceThumbnailCollapseButton
              collapsed={thumbnailCollapsed}
              onToggle={onThumbnailCollapseToggle}
              className="pointer-events-auto"
            />
          </div>
        ) : (
          <div className="relative h-96 aspect-square overflow-hidden rounded-lg border border-white/15 bg-black/70 shadow-lg ring-1 ring-black/30 backdrop-blur-md">
            <Image
              src={activeSourceImageUrl}
              alt={previewAlt}
              fill
              sizes="384px"
              unoptimized
              className="object-cover"
              draggable={false}
            />
            <div className="absolute bottom-0.5 right-0.5 flex items-center gap-1">
              {onRefreshWorlds && (
                <RefreshWorldsButton
                  refreshing={refreshingWorlds}
                  onRefresh={onRefreshWorlds}
                  className="pointer-events-auto"
                />
              )}
              <SourceThumbnailCollapseButton
                collapsed={thumbnailCollapsed}
                onToggle={onThumbnailCollapseToggle}
                className="pointer-events-auto"
              />
            </div>
          </div>
        )
      ) : (
        onRefreshWorlds && (
          <RefreshWorldsButton
            refreshing={refreshingWorlds}
            onRefresh={onRefreshWorlds}
            className="pointer-events-auto"
          />
        )
      )}
    </div>
  )
}

function SourceThumbnailCollapseButton({
  collapsed,
  onToggle,
  className = '',
}: {
  collapsed: boolean
  onToggle: () => void
  className?: string
}) {
  const Icon = collapsed ? CaretUpIcon : CaretDownIcon

  return (
    <Tooltip
      content={collapsed ? 'show original source image' : 'collapse original source image'}
      delayDuration={0}
      side="top"
    >
      <AppButton
        onClick={onToggle}
        className={`h-6 w-6 justify-center rounded border border-white/15 bg-black/70 p-0 text-white opacity-70 shadow-lg backdrop-blur-md ${className}`}
        aria-label={collapsed ? 'Show original source image' : 'Collapse original source image'}
        aria-pressed={collapsed}
      >
        <Icon size={15} weight="bold" />
      </AppButton>
    </Tooltip>
  )
}

function RefreshWorldsButton({
  refreshing,
  onRefresh,
  className = '',
}: {
  refreshing: boolean
  onRefresh: () => void
  className?: string
}) {
  return (
    <Tooltip
      content={refreshing ? 'refreshing local assets' : 'refresh local assets'}
      delayDuration={0}
      side="top"
    >
      <AppButton
        onClick={onRefresh}
        active={refreshing}
        className={`h-6 w-6 justify-center rounded border border-white/15 bg-black/70 p-0 text-white shadow-lg backdrop-blur-md ${className}`}
        aria-label="Refresh local assets"
      >
        <ArrowsClockwiseIcon size={12} weight={refreshing ? 'bold' : 'regular'} />
      </AppButton>
    </Tooltip>
  )
}
