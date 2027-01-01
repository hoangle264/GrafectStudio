type MhCodegenPayload = GrafcetStudioProject.CodegenPayload;
type MhFlowInfo = GrafcetStudioProject.FlowInfo;

declare function flushState(): void;
declare function ensureFlowAddressConfig(diag: GrafcetStudioProject.DiagramMeta | null | undefined, assignUniqueBase: boolean): unknown;
declare function ensureProjectVariables(): GrafcetStudioProject.ProjectVariables;
declare function syncVariableSignalAddressesFromDeviceTypes(): boolean;
declare function saveProject(): void;
declare function gvtFlushFocusedAddressInput(): void;
declare function cgResolveHostPlatform(target: string): string;
declare function cgGetDefaultUnitId(): string;
declare function cgGetSelectedDiagramIds(): string[];
declare function cgShouldPushSiemensTia(): boolean;
declare function cgGetSiemensTiaConfig(): {
  projectPath: string;
  deviceName: string;
  plcName: string;
  targetFolderPath: string;
  overwriteMode: string;
  tiaVersion: string;
};
declare function cgSetSiemensLadStatus(message: string, ok: boolean | null): void;
declare function cgRenderGeneratedFiles(files: GrafcetStudioProject.CodegenFile[]): void;
declare function showBusy(message: string, opts?: { maxMs?: number; onTimeout?: () => void }): void;
declare function hideBusy(): void;

interface MhWebViewMessage {
  type: string;
  payload: unknown;
}

function cgDebugLog(label: string, data: unknown): void {
  try {
    const line = '[cg] ' + label + ' ' + JSON.stringify(data);
    console.log(line);
  } catch (err) {
    console.log('[cg] ' + label + ' <unserializable>');
  }
}
function cgGetPayloadApi(): GrafcetStudioCodegenPayload.CodegenPayloadApi | null {
  return (window.GrafcetStudio && window.GrafcetStudio.codegenPayload as GrafcetStudioCodegenPayload.CodegenPayloadApi) || null;
}

function cgBuildPayloadContext(): GrafcetStudioCodegenPayload.PayloadContext {
  const context = {
    project,
    loadDiagramData,
    getAssets: cgGetCodegenAssets,
    ensureFlowAddressConfig: typeof ensureFlowAddressConfig === 'function' ? ensureFlowAddressConfig : undefined,
    ensureProjectVariables: typeof ensureProjectVariables === 'function' ? ensureProjectVariables : undefined,
    syncVariableSignalAddressesFromDeviceTypes: typeof syncVariableSignalAddressesFromDeviceTypes === 'function' ? syncVariableSignalAddressesFromDeviceTypes : undefined,
    saveProject: typeof saveProject === 'function' ? saveProject : undefined,
    getDefaultUnitId: cgGetDefaultUnitId,
    unitSignals: typeof GVT_UNIT_SIGNALS !== 'undefined' ? GVT_UNIT_SIGNALS : [],
    projectUnitStructSignals: typeof PROJECT_UNIT_STRUCT_SIGNALS !== 'undefined' ? PROJECT_UNIT_STRUCT_SIGNALS : [],
    onCodegenWarnings: function(warnings: string[]) { if (typeof toast === 'function' && warnings && warnings.length) toast('Warning: ' + warnings.join('; ')); }
  };
  return context;
}

function resolveStepAddress(step: GrafcetStudioProject.Step, flow: GrafcetStudioProject.DiagramMeta, platform?: string): GrafcetStudioCodegenPayload.ResolvedStepAddress {
  const api = cgGetPayloadApi()!;
  return api.resolveStepAddress(step, flow, platform, api.flowVariable(project, flow));
}

function cgBuildCSharpPayload(platform: string, unitId?: string): MhCodegenPayload {
  if (typeof gvtFlushFocusedAddressInput === 'function') gvtFlushFocusedAddressInput();
  if (activeDiagramId && typeof flushState === 'function') flushState();
  // The Scope step's diagram checkboxes narrow a single-unit run; without the list, the whole unit is generated.
  const diagramIds = unitId !== '__all__' && document.getElementById('cg-diag-list') && typeof cgGetSelectedDiagramIds === 'function'
    ? cgGetSelectedDiagramIds()
    : undefined;
  const payload = cgGetPayloadApi()!.buildCSharpPayload(cgBuildPayloadContext(), platform, unitId || cgGetDefaultUnitId() || '', diagramIds);
  if (platform === 'siemens-lad' && typeof cgGetSiemensTiaConfig === 'function') {
    // Preview and push both emit SimaticML for the TIA version picked in the modal.
    payload.tiaVersion = Number(cgGetSiemensTiaConfig().tiaVersion.replace(/^V/i, '')) || undefined;
  }
  return payload;
}

function cgGenerateSelectedUnit(): boolean {
  const target = (document.getElementById('cg-target') as HTMLSelectElement | null)?.value || 'Keyence';
  const platform = cgResolveHostPlatform(target);
  const unitId = cgGetDefaultUnitId();
  if (!unitId) {
    const pre = document.getElementById('cg-files');
    const stat = document.getElementById('cg-stat');
    if (pre) pre.textContent = 'No unit selected.';
    if (stat) stat.textContent = 'No unit selected';
    return false;
  }
  return cgGenerateViaHost(platform, unitId);
}
function cgGenerateAllUnits(): boolean {
  const target = (document.getElementById('cg-target') as HTMLSelectElement | null)?.value || 'Keyence';
  const platform = cgResolveHostPlatform(target);
  return cgGenerateViaHost(platform, '__all__');
}
/** Steps of the payload last sent to the host: the diagram may change before its code is shown. */
let cgStepNames: Record<string, string> = {};

function cgGenerateViaHost(platform: string, diagId: string): boolean {
  const chromeHost = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  const stat = document.getElementById('cg-stat');
  if (stat) stat.classList.remove('cg-stat-error');
  if (!(chromeHost && chromeHost.webview && typeof chromeHost.webview.postMessage === 'function')) {
    const pre = document.getElementById('cg-files');
    if (pre) pre.textContent = 'C# generator is available only inside the WPF host.';
    if (stat) stat.textContent = 'Host bridge unavailable';
    return false;
  }

  try {
    if (typeof cgShouldPushSiemensTia === 'function' && cgShouldPushSiemensTia()) {
      const codegenPayload = cgBuildCSharpPayload(platform, diagId);
      cgDebugLog('push payload summary', {
        platform,
        diagId,
        flowCount: (codegenPayload.flows || []).length,
        flows: (codegenPayload.flows || []).map(function(flow: MhFlowInfo) {
          const firstStep = (flow.steps || [])[0] || null;
          return {
            id: flow.id,
            name: flow.name,
            stepCount: (flow.steps || []).length,
            addressMode: flow.diagram && flow.diagram.addressMode,
            activeWord: flow.diagram && flow.diagram.activeWord,
            activeWordTag: flow.diagram && flow.diagram.activeWordTag,
            completeWord: flow.diagram && flow.diagram.completeWord,
            completeWordTag: flow.diagram && flow.diagram.completeWordTag,
            firstExec: firstStep && firstStep.execAddress,
            firstDone: firstStep && firstStep.doneAddress
          };
        })
      });
      const tiaConfig = typeof cgGetSiemensTiaConfig === 'function' ? cgGetSiemensTiaConfig() : { projectPath: '', deviceName: '', plcName: '', targetFolderPath: '', overwriteMode: '', tiaVersion: 'V19' };
      if (!tiaConfig.deviceName || !tiaConfig.plcName || !tiaConfig.targetFolderPath) {
        if (typeof cgSetSiemensLadStatus === 'function') cgSetSiemensLadStatus('Push failed: device, PLC, and block folder are required', false);
        if (stat) stat.textContent = 'Siemens TIA target config is incomplete';
        return false;
      }
      if (typeof cgSetSiemensLadStatus === 'function') cgSetSiemensLadStatus('Generating Siemens LAD XML in host...', null);
      chromeHost.webview.postMessage({
        type: 'PUSH_SIEMENS_LAD',
        payload: {
          platform: 'siemens-lad',
          templateRootPath: codegenPayload.templateRootPath || '',
          deviceLibraryPath: codegenPayload.deviceLibraryPath || '',
          outputPath: codegenPayload.outputPath || '',
          codegenPayload,
          ...tiaConfig
        }
      });
      return true;
    }
  } catch (err) {
    cgReportPayloadError(err);
    return false;
  }

  // The app waits on the run: building the payload, the host generating and drawing the result each take a moment
  // on a big project. The overlay goes up first and gets one frame to paint, then the payload is built; it comes
  // down when receiveGeneratedCode or receiveError has run.
  if (typeof showBusy === 'function') {
    showBusy(diagId === '__all__' ? 'Đang sinh code cho tất cả unit…' : 'Đang sinh code…', {
      onTimeout: function() {
        const stat = document.getElementById('cg-stat');
        if (stat) { stat.textContent = 'No reply from the C# host'; stat.classList.add('cg-stat-error'); }
        notifyError('Code generation: no reply from the C# host after 2 minutes.');
      }
    });
  }
  requestAnimationFrame(function() {
    setTimeout(function() {
      try {
        const payload = cgBuildCSharpPayload(platform, diagId);
        cgStepNames = GrafcetStudioOutputDiff.api.stepNames(payload.flows || []);
        chromeHost.webview!.postMessage!({ type: 'GENERATE_CODE', payload });
      } catch (err) {
        cgHideBusy();
        cgReportPayloadError(err);
      }
    }, 0);
  });
  return true;
}

function cgHideBusy(): void {
  if (typeof hideBusy === 'function') hideBusy();
}

function cgReportPayloadError(err: unknown): void {
  const pre = document.getElementById('cg-files');
  const stat = document.getElementById('cg-stat');
  const message = err instanceof Error ? err.message : String(err);
  if (pre) pre.textContent = 'Payload validation error: ' + message;
  if (stat) { stat.textContent = 'Payload validation failed'; stat.classList.add('cg-stat-error'); }
  notifyError('Code generation: ' + message);
}

function receiveGeneratedCode(output: { files?: GrafcetStudioProject.CodegenFile[]; warnings?: string[] } | string): void {
  try {
    cgShowGeneratedCode(output);
  } finally {
    cgHideBusy();
  }
}

function cgShowGeneratedCode(output: { files?: GrafcetStudioProject.CodegenFile[]; warnings?: string[] } | string): void {
  const warnings = (output && typeof output === 'object' && Array.isArray(output.warnings) ? output.warnings : [])
    .concat(typeof frGenerateNotes === 'function' ? frGenerateNotes() : []);
  cgSetChecks(warnings);
  // Nothing new since the user closed the list: no toast either.
  if (warnings.length && !cgNotesHidden('checks', warnings) && typeof toast === 'function') toast(`Generate Code: ${warnings.length} cảnh báo, xem danh sách ở bước Result`, { kind: 'warn' });
  const pre = document.getElementById('cg-files');
  const stat = document.getElementById('cg-stat');
  const files = output && typeof output === 'object' && Array.isArray(output.files) ? output.files : null;

  // Before anything is shown or marked loaded: the titles are stored with the baseline.
  if (files) GrafcetStudioOutputDiff.api.addTitles(files, cgStepNames);

  if (!files) {
    if (pre) pre.textContent = (typeof output === 'string' ? output : '') || '';
  } else if (typeof cgRenderGeneratedFiles === 'function') {
    cgRenderGeneratedFiles(files);
  } else if (pre) {
    pre.textContent = files.map(file => {
      const path = file && file.path ? file.path : 'Untitled.st';
      const content = file && file.content ? file.content : '';
      return '// FILE: ' + path + '\n' + content;
    }).join('\n\n');
  }

  if (stat) stat.textContent = files ? 'Generated ' + files.length + ' file(s) by C# host' : 'Generated by C# host';
}

function receiveError(payload: { source?: string; message?: string } | string): void {
  cgHideBusy();
  const pre = document.getElementById('cg-files');
  const stat = document.getElementById('cg-stat');
  const data = typeof payload === 'object' && payload ? payload : {};
  const source = data.source ? data.source : 'host';
  const message = data.message ? data.message : String(payload || 'Unknown error');
  notifyError('Code generation failed (' + source + '): ' + message);
  if (pre) pre.textContent = source + ' error: ' + message;
  if (stat) { stat.textContent = 'C# host error'; stat.classList.add('cg-stat-error'); }
}
