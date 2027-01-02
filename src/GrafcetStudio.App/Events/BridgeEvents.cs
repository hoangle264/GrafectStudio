using Prism.Events;

namespace GrafcetStudio.App.Events;

public class GenerateCodeRequestedEvent : PubSubEvent<GenerateCodePayload>
{
}

public class AiPermissionsRequestedEvent : PubSubEvent<AiPermissionsPayload>
{
}

public class PlcMonitorRequestedEvent : PubSubEvent<PlcMonitorPayload>
{
}

public class KvStudioRequestedEvent : PubSubEvent<KvStudioPayload>
{
}

public class McpSettingsRequestedEvent : PubSubEvent<McpSettingsPayload>
{
}

public class McpToolResultEvent : PubSubEvent<McpToolResultPayload>
{
}

public class ExportCodeRequestedEvent : PubSubEvent<ExportCodePayload>
{
}

public class BrowseCodegenPathRequestedEvent : PubSubEvent<BrowseCodegenPathPayload>
{
}

public class ReadTemplateFileRequestedEvent : PubSubEvent<ReadTemplateFilePayload>
{
}

public class ListTemplateVariablesRequestedEvent : PubSubEvent<PreviewTemplatePayload>
{
}

public class PreviewTemplateRequestedEvent : PubSubEvent<PreviewTemplatePayload>
{
}

public class SetTemplateRootRequestedEvent : PubSubEvent<SetTemplateRootPayload>
{
}

public class ListTemplateFilesRequestedEvent : PubSubEvent<ListTemplateFilesPayload>
{
}

public class ValidateTemplateRequestedEvent : PubSubEvent<ValidateTemplatePayload>
{
}

public class CreateOutputTemplateRequestedEvent : PubSubEvent<CreateOutputTemplatePayload>
{
}

public class WriteTemplateFileRequestedEvent : PubSubEvent<WriteTemplateFilePayload>
{
}

public class PushSiemensLadRequestedEvent : PubSubEvent<PushSiemensLadPayload>
{
}

public class ReadVariableWorkbookRequestedEvent : PubSubEvent<ReadVariableWorkbookPayload>
{
}

public class ExportVariableWorkbookRequestedEvent : PubSubEvent<ExportVariableWorkbookPayload>
{
}

/// <summary>Read the Flows / Relations / Cases sheets of a workbook (design view, nothing is stored).</summary>
public class ReadFlowRelationsRequestedEvent : PubSubEvent<ReadVariableWorkbookPayload>
{
}

public class CheckFlowRelationsRequestedEvent : PubSubEvent<FlowRelationsEditPayload>
{
}

public class SaveFlowRelationsRequestedEvent : PubSubEvent<FlowRelationsEditPayload>
{
}

/// <summary>Device Library editor: read Devices.json.</summary>
public class LoadDeviceLibraryRequestedEvent : PubSubEvent<DeviceLibraryRequestPayload>
{
}

/// <summary>Device Library editor: check edits against the rules; nothing is written.</summary>
public class ValidateDeviceLibraryRequestedEvent : PubSubEvent<DeviceLibraryRequestPayload>
{
}

/// <summary>Device Library editor: check edits, then write Devices.json (after a backup).</summary>
public class SaveDeviceLibraryRequestedEvent : PubSubEvent<DeviceLibraryRequestPayload>
{
}

/// <summary>Linked workbook file: check, open in Excel, watch, back up.</summary>
public class VariableWorkbookFileRequestedEvent : PubSubEvent<VariableWorkbookFilePayload>
{
}
