# Wallpaper Engine editor bridge

Scope is Wallpaper Engine 2.8.52 and the [bundle fingerprint and line-number recipe](editor-ui.md#evidence-and-reproduction). An AST pass inventoried calls to `host.callEditor`, `host.callUI`, `host.callDeferred` and direct calls to browser globals. The inventory covers all 170 literal editor method names, 65 literal generic scene actions and 15 literal model actions. A source pass examined forwarding via `apply`, dynamic arguments, helpers, and native-to-JS functions exported on globals. For a cross-check, ASCII strings in `bin/wallpaperui.exe` include `editorObject` at decimal file offset 11286664, a large block of method names immediately after it, and editor callback names before and after that block. Names and payloads observed statically describe the frontend build. Native validation rules and actual runtime call order were not captured.

## Transport

- Angular's run block exports `window.rootScope`, `window.utilsService` and `window.skinService`, then waits for the first routed view and calls the injected `window.global.jsInit()`. `EditorCtrl` exports its scope as `window.editorCtrl`. Source 337–374, 8405.
- `host.callEditor(method, ...args)` delegates to `callDeferred("editorObject", method, ...args)`. `host.callUI` uses `"ui"`. The transport directly calls `window[object][method].apply(window[object], args)` after truncating arguments at the first JavaScript `undefined`. Objects generally cross as JavaScript values. Some callers explicitly pass JSON strings. Source 14019–14057.
- Before the invocation, `callDeferred` installs `window[method + "Callback"]` and `window[method + "CallbackError"]`. Normal callbacks resolve a `$q` promise, whose consumers take the first payload. Error callbacks use the first argument as display text unless suppressed and reject with the optional second argument. Either callback clears both slots. `genericSceneAction` appends `_<action>` before the callback suffix, using its first argument. `modelAction` does the same with its second argument. The slot key has no request ID or object namespace. Two simultaneous calls with the same callback base can overwrite those slots. Source 14016–14047.
- Asynchronous pushes are separate calls to exported scopes and services. The native executable contains both those scope/method names and direct snippets such as `window.previewCtrl.notifyShaderReload(` and `window.dragdrop.onNativeDropEvent(`. Several native messages carry an object literal that the JavaScript receives as an object. No `cefQuery` dispatch is involved in the JavaScript-facing editor path.

The following tables use positional argument order. `json(T)` means the frontend explicitly serializes a value to a JSON string. `?` marks an optional argument or field observed to be absent. An arrow introduces return fields read by the UI, where useful. A type or field called “native” is passed through from an earlier native result. Evidence numbers are lines in the beautified bundle unless marked as executable offsets.

## UI → `window.editorObject`

### Project lifecycle and project files

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `getTemplates` | No args (`undefined` is dropped). → choices grouped for project creation. | 13822 |
| `getProjects` | `[countOnly?: boolean]`. `true` → count. No arg → projects with `project` path and listing metadata. | 13987, 15345 |
| `getWallpaperDetails` | `[projectPaths: string[]]` → recent project details. | 13993 |
| `createNewProject` | `[json({type, title, template?, file?, filelist?, schemecolor?, …}), resizeChoiceOrFalse]` → project reference used to open it. | 13834–13847, 13859–13882, 13901–13967 |
| `openProject` | `[projectPath]` → `{data, tree, scene?, objectproperties?, scenegeneraldata?, scenegeneralproperties?, availableassets?, availablefonts?, localstorageinfo?, …}`. | 8188–8246 |
| `closeProject` | `[true]` after a failed open. Meaning of flag not resolved. | 8261 |
| `deleteProject` | `[projectPath]`. | 8362 |
| `checkUnsavedChanges` | No args. → truthy if prompt is needed. | 8174 |
| `confirmUnsavedChanges` | `[saveChanges?: boolean]`, with true for Save and false for Discard when a choice was needed. | 8162–8183 |
| `confirmClose` | `[saveChanges: boolean]`, following the close confirmation. | 11700–11703 |
| `saveEditorSettings` | `[json(editorSettings)]` including saved panel layouts and recent paths. | 10046–10057, 14084 |
| `saveProjectData` | `[json(project.data)]`. | 9366, 9390, 12907 |
| `saveSceneGeneralData` | `[json(project.scenegeneraldata)]`. | 9370, 9394, 12914, 19186 |
| `applyTemporaryProjectData` | `[json({general: {properties: changedUserPropertyDefinitions}})]` during script preview. | 12892–12907 |
| `forceSave` | No args. Called at the end of manual Save and Save As preparation. | 9376, 9400 |
| `saveAs` | `[name: string]` → project path for reopen. | 9413 |
| `replaceFile` | `[selectedFileName, replacementPath]`. | 10234–10236 |
| `readProjectFile` | `[projectRelativePath]` → source text. | 8651–8659 |
| `writeProjectFile` | `[projectRelativePath, sourceText]`. | 8721–8726 |
| `readJsonFile` | `[assetPath]` → parsed record used by script asset UI. | 25661 |
| `openInExplorer` | No args. | 9656 |
| `applyWallpaper` | No args. | 9455 |
| `getUnusedAssets` | No args. → table of unused files used by cleanup dialog. | 31306 |
| `cleanUnusedAssets` | `[unusedFilePaths: string[]]`. | 31280–31289 |
| `navigateToFile` | `[filePath]`. | 31302 |

### Import, asset browser and compiler entry points

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `importFile` | No args. → chosen source path. | 13885 |
| `getImportFileList` | `[sourcePath]` → files to package for web/application wallpaper. | 13954, 13962 |
| `validateVideoFile` | `[videoPath]`. Failure can drive a video-size dialog. | 13902, 10090 |
| `getDominantColorFromFile` | `[sourcePath]` → `{schemecolor}`. | 13828 |
| `getResizeRecommendationsFromFile` | `[sourcePath]` → `{width,height,options,enabled,portraitwarning}`. | 13925–13945 |
| `checkBadGIF` | `[sourcePath]` → `{error}` for import-warning logic. | 13919, 17001, 19144 |
| `importImage` | `[pathOrPaths?, textureFormat?, options?]`. Main importer supplies a path or opens a picker. The texture route can supply an array of paths and options such as `subDirectory`, `ismodeltexture` or importer config overrides. → import info with `config`, `materials` and file metadata. | 8862–8872, 11917–11939 |
| `importModel` | `[modelPath]` → importer input including model config, materials and file metadata. | 8840–8845, 16875–16916 |
| `importSound` | `[sourcePath?]` → `{file}` for `addSound`. | 8903, 10536, 12210 |
| `importFontFile` | `[path?]`. Passes first dropped path or opens picker. | 12716–12718 |
| `getShaderPresets` | `[shaderPresetKey]` from import config. | 16977–16994 |
| `selectModelTexture` | `[{selected?: path, directory?: path}]` → `{file,name}`. Used for texture and normal map. | 16901, 16911 |
| `importAssetCopyFiles` | Dynamic `[json(importInfo)]` → destination path. JS uses `importInfo.config.copycommand`; executable labels this entry `importAssetCopyFiles`. | 16928–16945, exe 11287072 |
| `importModelAddToScene` | Dynamic `[destinationPath, importInfo.jsonConfig?]` → insertion result. JS uses `importInfo.config.addcommand` after successful compilation; executable labels this entry `importModelAddToScene`. | 16954–16966, exe 11287096 |
| `replaceTexture` | `[json(templateProperty.parameters ?? {})]` → chosen replacement source. | 19139–19146 |
| `replaceTextureCopyFiles` | `[sourcePath, json(templateProperty)]` Starts replacement processing. The UI tracks the source path from the previous picker call. | 19159–19165 |
| `getTextureSize` | `[texturePath]` → `{width,height}`. | 19177 |
| `findRenderableByMaterial` | `[materialPath]` → result consumed as `{id}`. | 19185–19189 |
| `getTexturePreview` | `[{path,size?: number,id?,isasync?: boolean}]` → `{data}` for synchronous requests. Async updates use `utilsService.updateTexturePreview`. | 16893, 18203, 21409 |
| `getAvailableTextures` | `[subDirectory: string]`, empty string for root. → texture browser list. | 21430 |
| `getAssetProperties` | `[assetPath]` → asset inspector properties. | 12728–12736 |
| `markResourceSelected` | `[assetPath]`. | 12728 |
| `createAsset` | `[{type: "material", path}]`. | 12760 |
| `importTextureFile` | `[{material,texture,texturepath?,component?,tag}]`. Missing `texturepath` for reset. A render target can use `"_rt_imageLayerComposite_" + layerId + "_a"`. | 11942–11978, 12051 |
| `exportTextureFile` | `[texturePath, isComponent]` from the texture menu. | 11951–11952, 18173–18179 |
| `duplicateTextureFile` | `[{material,texture,tag}]`. | 11982–11994 |
| `selectExternalApp` | `[appKind]` → executable path saved into an editor setting. | 14064–14067 |
| `checkExternalApp` | `[configuredExecutablePath]`. A rejection can open the external-app picker. | 14069–14085 |

There is no generic `compile` browser method in the importer. The native file-copy/replace operations precede compiler events. `compileCtrl.start()` and `compileCtrl.cancel()` are local progress-widget methods. The character-separation tools have their own foreground compiler commands. Source 16939–16969, 19160–19193, 19210–19273.

### Scene tree and inspector

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `listAvailablePresets` | `["scene2d" or "scene3d"]` → native preset groups consumed by the Add Layer dialog. | 12058–12147 |
| `addTextLayer` | `[{text}]`. | 12164 |
| `addCompositionLayer` | No args for fullscreen layer, `[{projectlayer: true}]` for project layer, or `[{width,height}]` for sized composition. | 12166–12196 |
| `addSolidLayer` | `[{color,width,height,instanced?: true}]`. | 12172–12185 |
| `addTransformLayer` | No args. | 12187–12189 |
| `addLight` | `[{color}]`. | 8847–8848, 12216–12218 |
| `addCamera` | No args. | 8850–8851 |
| `addPostProcessingCtrl` | No args. | 12225–12227 |
| `addPreset` | `[json(selectedPreset)]`. | 12229 |
| `addLayersFromWorkshopAsset` | `[json(selectedWorkshopAsset)]`. | 12232 |
| `addAssetToScene` | `[json(asset), insertionIndex, parentId?]`. | 10302–10308 |
| `addSound` | `[soundPath, renderableId?, insertionIndex?]`. Without owner, creates a layer. With owner, inserts a sound into its list. | 8905, 10542, 12212 |
| `duplicateRenderable` | `[renderableId]`. | 12711 |
| `removeFromScene` | `[renderableIds: Id[]]`. The UI includes the selected layer and its descendants. | 10281–10295 |
| `sendSceneOrderChange` | `[{from,to,count,parent?,updateGraph?,attachment?}]`. Indices/count describe the flat tree. Empty attachment clears it. | 10300, 12482–12593 |
| `setSelectedRenderable` | `[resourceId, resourceKey, json([{key,id}, …])]`. Last argument is the selection breadcrumb. | 12920–12936 |
| `sendAssetPropertyChange` | `[{id,key,tag,properties,options?}]`. `properties` maps descriptor key to raw value or `{value,user?,script?,scriptproperties?,animation?}`. Tags include `main`, `particle` and `model`. The owner id/key may be overridden by the descriptor. | 10365–10415, 20885–20887, 21169–21171 |
| `getPropertiesOriginalValues` | `[{tag: "main",properties: [{key,id}, …]}]`. Values seed an animation edit. | 11080–11096 |
| `removeRenderableItem` | `[ownerId, itemIdOrIndexString, itemKey?]`. | 10548–10555 |
| `dragRenderableItem` | `[ownerId, from, to, itemKind?]`. Known kind tags `puppetsingleanimation`, `animationlayer`, `puppetblendshape`, `puppetexpression`, `camerapath`. | 10560, 11448–11677 |
| `centerRenderable` | `[id, offset?: vectorString, save?: boolean]`. Includes `"0 0 0", false` for a template resize. | 12403, 12411, 19188 |
| `rotateRenderable` | `[id, 2, radians]`. UI's clockwise/counterclockwise actions rotate around axis index 2. | 12418, 12425 |
| `moveRenderable` | `[id, x, y, z]` or `[id, referenceLayerId]`. | 8884–8893 |
| `performUndoRedo` | `[redo: boolean]`, false for Undo. | 8912–8918 |
| `getAllAttachments` | No args. → attachment choices for inspector. | 17749 |
| `startPickPosition` | `[ownerId, propertyKey]` → position picked in preview. | 18995–19003 |
| `endPickPosition` | `[false]` on cancel. | 18988 |
| `getUsedUserProperties` | No args. → `{activeUserProperties}`. | 23392 |
| `performUserTextureTest` | `[userPropertyKey]`. | 23519 |
| `performUserShortcutTest` | `[userPropertyKey]`. | 23522 |
| `canRunScriptPreview` | No args. → value consumed as a preview-enabled flag. | 10354–10363 |
| `runScriptPreview` | `[enabled: boolean]`. | 10718–10742 |

Layer insertion callbacks are usually handled by `EditorCtrl.T(result, targetIndex?)`. It reads `{items, index?, objectproperties?, userproperties?, info?: {key,title,message}}`, splices the returned items into the tree, merges descriptors and chooses the first new item. Source 8322–8344.

### Effects, particles, models

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `listAvailableEffects` | No args. → native available effects list. | 8542, 10470 |
| `checkEffectCompatibility` | `[json(effectChoice)]` → compatibility/upgrade decision consumed by confirmation UI. | 10495–10519 |
| `addEffect` | `[renderableIdAsString, json(effectChoice), skipUpgrade: boolean]` → `{items,objectproperties}`. | 10522–10529 |
| `getEffectConfig` | `[renderableId, effectId]` → copyable effect configuration. | 12001, 12029, 12622 |
| `addEffectFromConfig` | `[renderableId, effectConfig, effectIdToDuplicate?]`. | 12009, 12031, 12636 |
| `applyEffectConfig` | `[renderableId, effectId, effectConfig]`. | 12019 |
| `duplicateEffectForEditing` | `[json(effectChoice)]`. | 10483 |
| `deleteCustomEffect` | `[json(effectChoice)]`. | 10486 |
| `exportListModalPreviews` | `[[{path,preview}, …]]`, derived from shown gallery entries. | 20251–20278 |
| `startEffectPreview` | `[effectPathOrEmptyString, previewDescriptor]`. A selected variant can substitute its own preview. | 20300, 20307, 20324 |
| `stopEffectPreview` | No args. | 20356 |
| `createParticle` | `[{name,source}]` → new particle path/asset. | 12197–12202, 20994, 21020 |
| `addParticle` | `[particleAsset]`, taken from particle creation. | 12202 |
| `applyParticle` | `[ownerId, particleAsset]`. | 12268 |
| `reloadParticles` | No args. | 12269 |
| `loadParticleInEditor` | `[particlePath, particleEditorSettings]` → `{id,elementGroups?,…}`. | 20863–20868 |
| `updateParticleEditorSettings` | `[particleEditorSettings]`. | 20926 |
| `saveParticle` | `[particleId, particlePath]`. | 20872 |
| `deleteParticle` | `[particlePath]`. | 20950–20964 |
| `getParticleStats` | `[particleId]` → preview stats, polled by modal. | 20856–20861 |
| `getAvailableParticleElements` | `[elementGroup]` → presets for the chosen element group. | 21044 |
| `addParticleElement` | `[particleId, elementGroup, elementChoice]`. | 21061 |
| `orderParticleElements` | `[particleId, elementGroup, from, to]`. | 21068 |
| `removeParticleElement` | `[particleId, elementGroup, elementId]`. | 21076 |
| `duplicateParticleElement` | `[particleId, elementGroup, elementId]`. | 21082 |
| `stopParticleEditorPreview` | No args. | 21105 |
| `loadModelEditor` | `[modelPath]` → `{id,properties: {bones,clips,attachments,animations,…}}`. | 21184–21219, 21336–21337 |
| `saveModel` | `[modelId, path]`. | 21244 |
| `reloadModel` | `[modelPath]`. | 9238 |
| `stopModelEditorPreview` | No args. | 21340 |
| `getBoneInfos` | `[renderableOrSourceKey, boneId?]`. Used for physics constraints and blend-shape settings. | 9210, 28350, 29478 |
| `modelAction` | `[modelId, action, ...args]`. See the action table below. | 21253–21256 |

### Preview, animation and painting

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `previewSizeChanged` | `[cssLeft,cssTop,devicePixelWidth,devicePixelHeight,previewTag]`. | 14969–14978 |
| `previewToggleVisibility` | `[visible: boolean]`. | 14984–14986 |
| `restartPreview` | No args. | 9668 |
| `sceneMouseMove` | `[json({tag,mode,x,y,type,key?,shift?,alt?,ctrl?})]`. Modes `enter`, `leave`, `move`, `down`, `up`. `x/y` use device pixels and flipped Y. Cancel maps to `up`. | 15069–15076, 15135–15275 |
| `sceneMouseWheel` | `[{tag,delta,type: "mouse"}]`. | 15261 |
| `sceneKey` | `[json({tag,mode: "down" or "up",key: keyCode})]`. | 15288, 15296 |
| `scenePaintOverrideMove` | `[{x,y,key}]`. Alt-drag uses offsets as received from the DOM. | 13284–13288 |
| `setGridVisible` | `[visible: boolean]`. | 8128 |
| `setSelectionBoxVisible` | `[visible: boolean]`. | 8131 |
| `setEditorGraphicsFlagsVisible` | `[{[settingKey]: boolean}]`; observed keys `showparticlecollision`, `showparticlecontrolpoints`, `showhitboxes` and `showcapsules`. | 8133–8137, 8209–8213, 9744–9818 |
| `setGizmoMode` | `[mode, orientation?]`; modes include `none`, `multi`, `translate`, `rotate`, `scale`. | 10254–10258 |
| `setGizmoOrientation` | `["local" or "world"]`. | 10260–10265 |
| `setCameraMode` | `["fly" or "pivot"]`. | 10276–10278, template 31746 |
| `resetView` | No args. | 8820 |
| `getViewTransforms` | No args. → native viewport transform snapshot. | 12302–12306 |
| `setViewTransforms` | `[transformSnapshot]`; resets to `{origin: "0 0 0",zoom: 1}` for phone and desktop preview. | 12333–12354 |
| `addCameraPath` | No args in the top-level camera path list. → new path descriptor. | 10428–10431 |
| `removeCameraPath` | `[pathId]`. | 10441 |
| `moveCameraTransform` | `[pathId, transformId, time]`. | 18440 |
| `addCameraTransformToPath` | `[pathId, time]`. | 18575 |
| `removeCameraTransformFromPath` | `[pathId, transformId]`. | 18587 |
| `startPlayback` | `[cameraPathId, cursorPosition]`. | 18549 |
| `pausePlayback` | No args. | 18472 |
| `setAnimationPreviewFrame` | `[{frame,id,key}]` for a puppet or camera track, or `[[{frame,id,key}, …]]` for property tracks. A frame of -1 clears preview. | 10900, 11239, 13029 |
| `setAnimationPreviewPlayback` | `[{play,id,key}]` for a puppet or camera track, or `[[{play,id,key}, …]]` for property tracks. | 10906, 11246, 13035 |
| `getAvailableAnimations` | `[ownerId]` → animation choices. | 11472 |
| `addAnimationLayer` | `[ownerId, animationChoiceValue]`. | 11482 |
| `beginPaint` | `[renderableId, material, textureIndex, component, paintOptions]`. Mode is in `paintOptions`. | 11772–11785 |
| `endPaint` | `[saveOrFinalizeFlag?]`. | 11790–11796 |
| `clearPaint` | No args. | 11809 |
| `applyPaintHistory` | `[undo: boolean]`, true for Undo and false for Repeat. | 11812, template 31746 |
| `updatePaintOptions` | `[paintOptions]`: mode, brush type, value/color, size/opacity/hardness, mask/shading and related display state. | 13179, 13226–13239 |
| `getCropSettings` | `[resourceId?]` → crop and generator context. | 11850–11853 |
| `cancelForegroundCompiler` | No args. | 30653 |

### Workshop, DLC, export and image tools

| Command | Arguments and observed result | Source |
| --- | --- | --- |
| `unlockPublishAchievement` | No args. | 8394 |
| `choosePublishMethod` | `["wallpaper" or "asset"]`. | 8395, 8539 |
| `preparePublishAssets` | `[{renderables,variantsenabled}]`, `[{path}]`, or a supplied script/asset descriptor. | 8520–8576, 10653–10687 |
| `getPublishInfoMessages` | No args. → `{message?,filelist?}` for warning UI. | 15579 |
| `requestUpdateProjectBackendTags` | No args. | 15592 |
| `checkSceneAnimated` | No args. `"noanimation"` triggers a confirmation. | 15480–15494 |
| `queryWorkshop` | `[{requiredTags,excludedTags,sort,text,page,token}]` → `{wallpapers,…}`. | 29519–29646 |
| `queryWorkshopPublishedFiles` | No args. Results stream to `ctrlReceivePublishedFiles.onPublishedFilesReceived`. | 21463–21470, 21509 |
| `deleteFileFromWorkshop` | `[workshopId]`. | 21504 |
| `isDLCInstalled` | `[dlcId]`. | 11864, 31234 |
| `installDLC` | `[dlcId]`. | 31242 |
| `uninstallDLC` | `[dlcId]`. | 31262 |
| `getDLCDownloadProgress` | `[dlcId]` → status/progress. | 31205 |
| `startVideoExport` | `[{width,height,fps,bitrate,duration,blend,format, …}]`. | 31100–31108, 31138 |
| `cancelVideoExport` | No args. | 31145 |
| `getImageDataUrl` | `[path]` → image data URL. | 30223–30228 |
| `updateCharacterSeparationMask` | `[maskPath, bitmap, grabCut]`. | 30241–30245 |
| `performGrabCut` | `[needsInit, sourcePath, maskPath, bg, fg, maskBias, maskQuality, maskSmoothingOrZero, fillEnabled, fillGaps, useGrabCut]`. | 30250–30264 |
| `finishCharacterSheetCreation` | `[guideData, destinationPath]`. | 30635–30644 |
| `performGenerateNormalMap` | `[src,dst,filter,blur,depth,threshold,detailsblur,detailsdepth,detailsinvert,exponent]`. | 30286–30299 |
| `performGenerateDepthMap` | `[src,dst,blur,outlineCompensation,autoContrast,invert,quality]`. | 30319–30330 |
| `genericSceneAction` | `[action, ...args]`; known actions below. | 9062–9262 and individual call sites |

## `genericSceneAction` payloads

All rows prepend the action name to the displayed argument list. The generic inspector control is `EditorCtrl.genericSceneAction(descriptor, inspectorScope)`. In the fallback it forwards `[descriptor.args, descriptor.value, ...extra]`; `descriptor.args` is supplied by the native property descriptor. `genericWebAction` may also send `[descriptor.value, descriptor.args.parameters]` after confirmation. The bundle cannot enumerate the full set of native-supplied descriptors. Source 9062–9287.

| Action | Arguments after action name | Source |
| --- | --- | --- |
| `addAnimation` | `[ownerId]`. | 11427 |
| `removeAnimation` | `[animationId]`. | 11443 |
| `duplicateAnimation` | `[animationId]`. | 11459 |
| `duplicateAnimationLayer` | `[ownerId, animationLayerId]`. | 11505 |
| `saveAnimation` | `[animationId, [{key,type,id,keyframes,channel}, …]]`. | 10789–10799 |
| `saveAnimationOptions` | `[animationId, animationOptions]`. | 10895 |
| `addBlendShape` | `[ownerId]`. | 11588 |
| `removeBlendShape` | `[blendShapeId]`. | 11601 |
| `duplicateBlendShape` | `[blendShapeId]`. | 11617 |
| `addExpression` | `[ownerId]`. | 11624 |
| `removeExpression` | `[expressionId]`. | 11637 |
| `duplicateExpression` | `[expressionId]`. | 11653 |
| `getPuppetExpressionMatrix` | `[target]` from descriptor. | 9195 |
| `setPuppetExpressionMatrix` | `[target, matrix]`. | 9201 |
| `getPuppetBlendShapeSettings` | `[target]` from descriptor. | 9205 |
| `setPuppetBlendShapeSettings` | `[target, settings]`. | 9213 |
| `selectExpressionBlendShapeMatrix` | `[id, row, column]`. | 18309 |
| `puppetGetBoneConstraintsConfig` | `[ownerId + ":" + propertyKey]`. | 11405 |
| `saveSkeletalPose` | `[ownerId, poseIdOr"0", name]`. | 11538 |
| `applySkeletalPose` | `[ownerId, poseId]`. | 11542 |
| `removeSkeletalPose` | `[ownerId, poseId]`. | 11545 |
| `orderSkeletalPoses` | `[ownerId, from, to]`; excludes the default entry in the UI list. | 11547–11550 |
| `selectVertexIsland` | `[ownerId, islandId]`. | 11558 |
| `selectAnimationBoneList` | `[ownerId, boneIds[]]`. | 11689 |
| `setPuppetGeometryVertexGizmo` | `[gizmoMode]`. | 10270 |
| `removePuppetWarp` | `[target]` from the object's descriptor. | 8794 |
| `checkImageSuitableForPuppetWarp` | `[renderableId]`. | 12947–12950 |
| `checkLockPuppetWarpGeometry` | `[target]` → numeric state governing the confirmation. | 9102–9128 |
| `lockPuppetWarpGeometry`, `unlockPuppetWarpGeometry` | `[target]` after UI confirmation. | 9093–9143, 9261 |
| `paintPuppetWarpWeights`, `paintPuppetWarpDepth` | `[target]`, after opening the matching brush mode. | 9076–9081, 9261 |
| `resetPuppetWarpWeights`, `resetPuppetWarpDepth` | `[target]`; Clear Paint sends the selected renderable ID for weight/depth editing. | 9066–9075, 11800–11806, 9261 |
| `resetSelectedPuppetWarpPose` | `[descriptorValue + ":" + selectedPoseValue]` when a pose is selected; otherwise the fallback sends descriptor value. | 9083–9092, 9261 |
| `puppetWarpSelectedVerticesDepthAuto` | `[target, depthFactor]`, factor defaults to 1 in the prompt. | 9144–9157, 9261 |
| `addCameraPath` | `[ownerId]`. | 11660 |
| `removeCameraPath` | `[cameraPathId]`. | 11672 |
| `duplicateCameraPath` | `[cameraPathId]`. | 11682 |
| `cameraEnterPOV`, `cameraExitPOV` | `[target]`. Enter installs the exit callback. | 9241–9246, 9261 |
| `cameraExitPOVPath` | `[cameraPathId]`. | 12977 |
| `cameraPathSave` | `[pathId, [{key,keyframes,channel}, …]]`. | 13122–13129 |
| `cameraPathSaveOptions` | `[pathId, options]`. | 13024 |
| `puppetGetAllClippingMasks` | `[target]` → list for the modal. | 9159–9168 |
| `puppetCreateNewClippingMask` | `[target, name]`. | 8593–8598 |
| `puppetDeleteClippingMask` | `[target, maskId]`. | 9170 |
| `puppetAssignClippingMask` | `[target, maskId]`. | 9183 |
| `paintPuppetClippingMask` | `[target]`, after creating a mask. | 8601, 9261 |
| `selectClippingMask` | `[ownerId, maskId]`. | 11583 |
| `startMaskEyeDropper`, `endMaskEyeDropper` | No action arguments. | 11823, 11830 |
| `textureAddVariant` | `[target, variantName]`. | 9247–9261 |
| `textureSortVariantOption` | `[variantOptionId, sortValue]`. | 18260 |
| `textureRemoveVariantOption` | `[variantOptionId]`. | 18263 |
| `textureSetVariantOptionBlend` | `[variantOptionId, "replace" or "alphablend"]`. | 17437–17440, 18266 |
| `textureReplaceVariantOption` | `[variantOptionId]`. | 18269 |
| `textureRenameVariantOption` | `[variantOptionId, name]`. | 18281 |
| `textureSetVariantOptionCondition` | `[variantOptionId, condition]`. | 18298 |
| `prepareCharacterSeparation` | `[referenceRenderableId]`. | 30906–30914 |
| `finishCharacterSeparation` | `[renderableId]`. | 9567, 12662 |
| `prepareNormapMapGeneration` | `[material, textureIndex]`. Spelling follows the actual call. | 30938–30944 |
| `prepareDepthMapGeneration` | `[renderableId]`. | 30970–30973 |
| `getBaseTexturePath` | `[renderableId]` → `{path}` for external tools. | 9589, 12677 |
| `runExternalImageEditor` | `[renderableId, editorExecutablePath, "other", sourcePath?]`. | 8977–8983, 12698 |
| `renameEditFile` | `["", destinationPath, desiredFilename]`. | 11890 |
| `confirmTextureChannelAvailability` | `[target]` from the descriptor. | 8765–8768 |
| `prepareTextureChannelEditing` | `[renderableId]`. | 31001 |
| `getTextureChannels` | `[renderableId]`. | 31031 |
| `addTextureChannel` | `[renderableId]`. | 30757 |
| `removeTextureChannel` | `[renderableId, channelId]`. | 30797 |
| `moveTextureChannel` | `[renderableId, channelId, listPosition]`. | 30813–30820 |
| `replaceTextureChannel` | `[renderableId, channelId]`. | 30826 |
| `finishTextureChannelEditing` | `[renderableId, alphaWriting]`. | 30844–30850 |
| `cancelTextureChannelEditing` | `[renderableId]`. | 30864–30869 |
| `cleanLocalStorage` | No action arguments. | 9643 |

The native action string block (exe offsets 11298752–11302416) supplies corroborating names and additional candidates for the descriptor-driven fallback. The following names are visible there. The JavaScript provides only the generic forwarding shape for these candidates; their native descriptor values and runtime reachability remain unverified.

| Area | Native string candidates without a specific JS call site |
| --- | --- |
| Puppet bones and geometry | `removePuppetWarpBone`, `setPuppetWarpRootBone`, `unlinkBoneFromParent`, `linkBoneToParent`, `cancelLinkBoneToParent`, `bringBoneToFront`, `bringBoneToBack`, `bringTrianglesToFront`, `bringTrianglesToBack`, `selectPuppetWarpTopologyVertices`, `selectPuppetWarpTopologyEdges`, `selectPuppetWarpTopologyFaces`, `addPuppetWarpTopologyVertices`, `removePuppetWarpTopologySelectedVertices`, `reducePuppetWarpTopologyVertices`, `removePuppetWarpTopologyInnerVertices`, `markPuppetWarpTopologyEdgesToOpen` |
| Weights, poses and depth | `normalizePuppetWarpWeights`, `smoothPuppetWarpWeights`, `resetPuppetWarpPose`, `resetPuppetWarpBindingPose`, `resetPuppetWarpReferencePose`, `resetPuppetWarpPivot`, `importPuppetWarpDepth`, `exportPuppetWarpDepth`, `beginUpdateBoneMask`, `endUpdateBoneMask`, `boneMaskSelectAll`, `boneMaskDeselectAll`, `renameSkeletalPose`, `resetPuppetWarpSelectedVertices`, `resetPuppetWarpSelectedVerticesDepth` |
| Attachments, texture and camera | `removeSelectedAttachment`, `getTextureChannelCropInfo`, `cameraEnterPOVPath`, `importPuppetReferenceOverlay`, `upgradePuppetModel`, `removePuppetClippingMask`, `textureRemoveVariant`, `textureAddVariantOption` |

The descriptor actions `genericActionMessage`, `configureModel`, `assignPuppetClippingMask`, `getPuppetExpressionMatrix` and `getPuppetBlendShapeSettings` are intercepted in the frontend. They display UI or invoke the explicit commands above. The matrix getters use actual calls with the same name. Source 9158–9240.

## `modelAction` payloads

All rows prepend `[modelId, action]`. The helper is `EditorModelEditorModalCtrl.callModelAction`; arguments after the action are flattened by `concat`. Source 21253–21256.

| Action | Arguments after action name | Source |
| --- | --- | --- |
| `setEditMode` | `["clips" or "attachments" or "events" or "constraints"]`. | 21131–21148 |
| `removeFBXfile` | `[fileEntryValue]`. | 21260 |
| `addFBXfile` | No args. | 21263 |
| `addClip` | `[clipSource]` → new clip descriptor. | 21266 |
| `removeClip` | `[clipId]`. | 21276 |
| `addAttachment` | No args. → attachment descriptor. | 21282 |
| `removeAttachment` | `[attachmentId]`. | 21292 |
| `addEvent` | `[selectedAnimationOrClipId]` → event descriptor. | 21301 |
| `removeEvent` | `[eventId]`. | 21312 |
| `playClipAnimation` | `[clipId]`. | 21349, 21352 |
| `playStaticAnimation` | `[animationId]`. | 21353–21354 |
| `stopAnimation` | No args. | 21359 |
| `selectAttachment` | `[attachmentId]`. | 21362 |
| `selectConstraintBone` | `[selectedBoneValue]`. | 21373 |
| `applyBoneConstraints` | `[json(constraintConfig)]`. | 21381 |

## UI → shared `window.ui` and `window.global`

These are reachable from the editor route, its modals or the shared app shell. Browse- and settings-only hosts are outside this inventory. The invocation is deferred unless marked direct.

| Target | Arguments and observed result | Source |
| --- | --- | --- |
| `global.jsInit` | Direct, no args. | 352 |
| `global._wpxLocale` | Direct, `[localeKey]` → `{success,translations}`, with translations supplied as JSON text. | 277 |
| `ui.close` | Direct, no args. | 444, 9475 |
| `ui.maximize`, `ui.minimize` | Direct, no args from title-bar template. | 31710 |
| `ui.refreshSkin` | Direct, no args from common skin service. | 507 |
| `ui.shellexecute`, `ui.openplatformbrowser` | Direct, `[url]`. | 16198–16199, 25076, 31181 |
| `ui.logError` | Direct, `[error]` if binding exists. | 14059 |
| `ui.updatedistro` | Direct, no args from shared distribution update prompt. | 15970 |
| `ui.startHotkeyListener`, `ui.stopHotkeyListener` | Direct, no args from the shared hotkey input. | 16622, 16640 |
| `ui.getVirtualKeyNames` | No args. Cached in the host service. | 14061–14062 |
| `ui.copyToClipboard` | `[text]`, e.g. serialized property selection, Workshop URL or dialog text. | 9306, 14145, 19683 |
| `ui.pasteFromClipboard` | No args. → text parsed by the property paste action. | 9309–9322 |
| `ui.subscribeWorkshopItem` | `[workshopId]`. | 8403 |
| `ui.unsubscribeWorkshopItem` | `[workshopId]`. | 8446 |
| `ui.getUserVote` | `["editorCtrl", workshopId]`. | 8405–8406 |
| `ui.setUserVote` | `["editorCtrl", workshopId, vote]`. | 8408–8409 |
| `ui.setFavorited` | `[workshopId, favorited]`. | 8412 |
| `ui.pollSteamUserInfo` | `[steamId, "editorCtrl"]`. | 8450 |
| `ui.checkWorkshopAgreementRequired` | No args. → whether to prompt. | 15511, 31169 |
| `ui.publishToSteam` | `[projectData, dependentProject?]` → `{needsToAcceptAgreement,id,workshopurl}`. | 15534–15540 |
| `ui.cancelPublishToSteam` | No args. → truthy means cancellation accepted. | 15549 |
| `ui.takeSnapshot` | `[{format,overlay}]` from Publish, or no args from Project Settings. → `{preview,format,overlay}`. | 15638–15647, 18716–18724 |
| `ui.importSnapshot` | No args. → imported preview path. | 15652, 18707–18727 |
| `ui.refreshAuthToken` | No args from common Steam-auth helper. No editor call to the helper was found. | 14090–14133 |

## Native → UI

Deferred callbacks use the generated global names above for every deferred command. For example, `openProjectCallback(project)`, `genericSceneAction_saveAnimationCallback(result)` and `modelAction_addClipCallback(clip)`. A corresponding `CallbackError(displayMessage?, rejectionPayload?)` is installed for each invocation. The table records separately named pushes. “Corroborated” means the JS handler also matches a native executable string or a native JS snippet. “Candidate” identifies an exposed JS handler whose native call was not independently isolated.

| Receiver | Arguments and effect | Evidence |
| --- | --- | --- |
| `editorCtrl.setEditorSettings` | `[{editor,config: {initialCommands?}}]`. `initialCommands` is JSON text with `file` or `source`. | 10046–10074, exe 11285880 |
| `editorCtrl.requestOpenProject` | `[{file? or source?}]`. Dismisses modals and runs unsaved-changes check. | 10076–10088, exe 11285904 |
| `editorCtrl.promptUnsaveChanges` | No args. Responds via `confirmClose` when the dialog resolves. | 11700, exe 11285824 |
| `editorCtrl.resetProject` | No args. Clears project state and returns to simple layout. | 10222–10232, exe 11292928 |
| `editorCtrl.replaceAssets` | `[tree, objectproperties, onlyChanged?: boolean]`. Full tree or by-ID replacements; descriptor maps merge. | 10166–10198, exe 11291768 |
| `editorCtrl.updateAvailableAssets` | `[{availableassets,availablefonts}]`. | 10200–10218, exe 11291624 |
| `editorCtrl.updateAssetProperties` | `[[{id,key,properties? or changedproperties?: [{key,value,linkScript?,linkUser?,linkAnimation?}]}, …]]`. | 10123–10154, exe 11291880 |
| `editorCtrl.updateLocalStorageInfo` | `[nativeLocalStorageInfo]`. | 10219–10221, exe 11291656 |
| `editorCtrl.updateResourceSelection` | `[id,key,json([{id,key}, …])]`. Stack JSON is optional in JS. | 10452–10466, exe 11296696 |
| `editorCtrl.navigateProperty` | `[key,id]`. | 10447–10451, exe 11285960 |
| `editorCtrl.navigateBackwards`, `editorCtrl.navigateForwards` | No args. | 12775, 12793, exe 11286592 and 11286616 |
| `editorCtrl.reselect` | No args. Rebuilds display for current selection. Native string match exists, but the exact native receiver is inferred. | 9294, exe 11299776 |
| `editorCtrl.onGizmoActivated` | `[active: boolean]`. Adjusts counter used to suppress feedback while native gizmo edits. | 10120, exe 11295688 |
| `editorCtrl.updateUndoState` | `[{canundo,canredo}]`. | 12239, exe 11285984–11286000 |
| `editorCtrl.updatePaintHistoryState` | `[{canundo,canrepeat}]`. | 11815, 31746, exe 11291856 |
| `editorCtrl.updateEyeDropperValue` | `[normalizedValue]`, converted to a clamped 0–255 brush value. | 11832, exe 11291944 |
| `editorCtrl.endMaskEyeDropper` | No args. Candidate push to clear the crosshair and ask the host to end picking. | 11826–11831, exe 11295712 |
| `editorCtrl.updateAnimationPreviewPlaybackFrames` | `[[{id,key,frame}, …]]`. Finds matching curve pane by tag. | 10980–10985, exe 11291904 |
| `editorCtrl.updateRenderStats` | `[stats]`; visible keys include `drawcalls`, `programcount`, `renderedprimitives`, `framebuffercopies`, `rendertargetstatechanges`, `texturememory`, `lightcount`, `particlecount`, `particlememory`, `particlesimulationtime`, `scriptexecutiontime`, `videotexturecount`, `clippingmaskpasses`. | 12236, 31746, exe 11286024–11286376 |
| `editorCtrl.updateScriptMessages` | `[[{name?,message,line?,column?,errorlevel?, …}, …]]`. Broadcasts a local `onScriptMessage` per entry. | 12242, 10714, 25722, exe 11286400–11286440 |
| `editorCtrl.showVideoSizeError` | `[file,size]`. | 10090, exe 11292432 |
| `editorCtrl.showGenericError` | `[{title,message}]`. | 10102, exe 11298144 |
| `editorCtrl.showLimitError` | `[{title,message,value}]`. | 12358, exe 11295912 |
| `editorCtrl.updateSteamProperties` | `[projectDataPatch]`. | 10112, exe 11291016 |
| `editorCtrl.updateGeneralSettings` | `[generalPatch]`. | 10117, exe 11200728 |
| `editorCtrl.updateAssetData` | `[workshopAssets[]]`. Merges by `workshopid` and reacts to `status` values `installed` and `unsubscribed`. | 8623–8649, exe 11285760 |
| `editorCtrl.onReceivePublishedAssets` | `[publishedAssets[]]`. Appends results to asset-publish chooser. | 8620, exe 11291040 |
| `editorCtrl.registerSteamUser` | `[{id,name,avatar}]`. | 8613–8618, exe 11308208 |
| `editorCtrl.applyUserVote` | `[workshopId,vote]`. | 8604–8611, exe 11307376 |
| `editorCtrl.updateWorkshopStatus` | `[status]` with `complete` read by UI; receiver is a candidate on the editor because the method also exists in the browse UI. | 9334–9338, exe 11199896 |
| `particleEditorCtrl.replaceAssets` | `[{elementGroups,properties}]`. | 20929–20942, exe 11291768 and 11291800 |
| `modelEditorCtrl.replaceAssets` | `[{properties: {bones,clips,attachments,animations,…}}]`. | 21184–21220, exe 11291768 and 11291824 |
| `modelEditorCtrl.updateAssetProperties` | `[[{key,id,changedproperties}, …]]`. Constraints switch selected bone; the attachment path applies changed values. | 21222–21239, exe 11291824 and 11291880 |
| `previewCtrl.onPreviewSizeChanged`, `previewEffectCtrl.onPreviewSizeChanged`, `previewParticleCtrl.onPreviewSizeChanged`, `previewModelCtrl.onPreviewSizeChanged` | `[{handle}]`. A truthy handle is uploaded through `WebGL2.texImage2DShared`. Falsy handle hides the preview. | 14987–15033, exe 11285584–11285664 and 11290280–11290296 |
| `previewCtrl.notifyShaderReload` | `[reloading: boolean]`. Counts active reloads to control overlay. | 15045–15060, exe 11292624–11292656 |
| `compilerService.onCompileStarted` | `[{mode?,current,total,texture?}]`. `current/total` drive progress. | 17107, 19221–19247, exe 11291488–11291520 |
| `compilerService.onCompileFailed` | `[errorMessage]`. | 17112, exe 11291456 |
| `compilerService.onCompileFinished` | `[warningMessage?: string]`. Calls listeners without args. | 17117–17121, exe 11291568 |
| `exportStatusCtrl.updateExportStatus` | `[{progress, error?, complete?}]`. | 31120–31128, exe 11286520–11286544 |
| `editorSteamPublishModalCtrl.setPublishProgress` | `[message,percent,preventCancel]`. | 15559, exe 11306392 |
| `editorSteamPublishModalCtrl.setWorkshopId` | `[{workshopid,workshopurl}]`. | 15565, exe 11306608 |
| `editorSteamPublishModalCtrl.onPublishError` | `[errorMessage]`. | 15568, exe 11306416 |
| `ctrlReceivePublishedFiles.onPublishedFilesReceived` | `[publishedFiles[]]`; chunks append to the Delete Uploads list. | 21463–21470, exe 11291072–11291104 |
| `dragdrop.onNativeDropStart` | `[[{file}, …], x,y]`. | 17362, native snippet |
| `dragdrop.onNativeDropMove` | `[x,y]`. | 17377, native snippet |
| `dragdrop.onNativeDropEvent` | `[x,y]`. Uses files held by `onNativeDropStart`. | 17384, native snippet |
| `dragdrop.onNativeDropStop` | No args. | 17371, native snippet |

Shared startup, settings and shell messages reachable on the editor route:

| Receiver | Arguments and effect | Evidence |
| --- | --- | --- |
| `utilsService.cppInit` | `[language, steamLanguage]`. | 16204, exe 11306112 |
| `utilsService.setAvailableLanguages` | `[[{label,value, …}, …]]`. | 16333, exe 11306288 |
| `utilsService.setKnownExtensions` | `[{[extensionCategory]: extensions[]}]`. Used to validate drops. | 16355–16360, exe 11306336 |
| `utilsService.setAvailableTags` | `[tags, additionalTagList?, additionalTagList?]`. | 15852, exe 11202344 |
| `utilsService.setAvailableAssetTags` | `[typeTags, genreTags]`. | 15855–15862, exe 11290256 |
| `utilsService.updateTexturePreview` | `[{id,data}]`. | 16376, exe 11286568 |
| `utilsService.lockAgeRating` | No args. | 16213, exe 11306136 |
| `utilsService.showError`, `utilsService.showSuccess` | `[text, timeoutMs?]` for errors and `[text]` for success. | 15925, 15933, exe 11291168 and 11291320 |
| `utilsService.showBuildVersionError`, `utilsService.showAvailableDistroUpdate` | `[callerVersion, appVersion]` and `[updateInfo]`, respectively. | 15936, 15954, exe 11306176 and 11306232 |
| `utilsService.onHotkeyUpdate` | `[hotkey]`, delivered to the registered listener. `hotkey.cancel` or `hotkey.finished` ends capture. | 16627, exe 11305360 |
| `skinService.setWindowsVersion` | `[version,build,bitness]`. | 485, exe 11306088 |
| `skinService.setMaximized`, `skinService.setMaximizeEnabled` | `[boolean]`. | 509–514, exe 11305208 and 11306048 |
| `skinService.flashWindow` | No args. | 515, exe 11305392 |
| `skinService.onOSModalChanged` | `[active: boolean]`. | 524, native snippet |
| `skinService.onOSProviderConnectionChanged` | `[connecting: boolean]`. | 527, exe 11307408 |

The JS-side `$broadcast` names used by the editor, including `undoRedoBegin`, `undoRedoPerformed`, `onScriptMessage`, `onNativeDropStart` and `previewtoggle`, are internal Angular events. Native sends through the exported functions above.
