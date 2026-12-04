using GrafcetStudio.Domain.Models;
using SimaticML.API;
using SimaticML.Blocks;
using SimaticML.Enums;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Xml;

namespace GrafcetStudio.App.Generators.Siemens;

public sealed class SiemensDbUdtGenerator : ICodeGenerator
{
    private static readonly SimaticDataType STRING = new("String", 0);

    public string Platform => "siemens-db";

    public IEnumerable<CodegenFile> GenerateFiles(CodegenPayload payload)
    {
        if (payload.SharedFlowStruct is not { Enabled: true } sharedStruct)
        {
            yield break;
        }

        SiemensTiaXmlVersion.Apply(payload.TiaVersion);

        var structTypeName = SanitizeBlockName(sharedStruct.StructTypeName);
        var udtDoc = BuildSharedFlowUdtDocument(structTypeName, sharedStruct.Members);
        yield return new CodegenFile
        {
            Path = structTypeName + ".xml",
            Content = ToString(udtDoc)
        };

        foreach (var flow in payload.Flows ?? new List<FlowInfo>())
        {
            var flowName = flow.Name;
            if (string.IsNullOrWhiteSpace(flowName)) continue;
            var instanceName = "ST_" + SanitizeBlockName(flowName);
            var dbDoc = BuildFlowInstanceDbDocument(instanceName, structTypeName, sharedStruct.Members);
            yield return new CodegenFile
            {
                Path = instanceName + ".xml",
                Content = ToString(dbDoc)
            };
        }
    }

    private static XmlDocument BuildSharedFlowUdtDocument(string structTypeName, IEnumerable<SharedFlowStructMember> members)
    {
        var udt = new BlockUDT();
        udt.Init();
        udt.AttributeList.BlockName = structTypeName;

        foreach (var m in members)
        {
            var name = SanitizeMemberName(m.Name);
            var member = udt.AttributeList.NONE.AddMember(name, MapDataType(m.Type));
            if (!string.IsNullOrWhiteSpace(m.Comment))
            {
                member.AddComment(SimaticMLAPI.CULTURE, m.Comment);
            }
        }

        return SimaticMLAPI.CreateDocument(udt);
    }

    private static XmlDocument BuildFlowInstanceDbDocument(string instanceName, string structTypeName, IEnumerable<SharedFlowStructMember> members)
    {
        var db = new BlockGlobalDB();
        db.Init();
        db.AttributeList.BlockName = instanceName;

        var structType = new SimaticDataType(structTypeName, 0);
        db.AttributeList.STATIC.AddMember("Data", structType);

        return SimaticMLAPI.CreateDocument(db);
    }

    private static SimaticDataType MapDataType(string? value)
    {
        var normalized = NormalizeTypeName(value).Replace(" ", string.Empty);
        return normalized.ToUpperInvariant() switch
        {
            "BOOL" or "BOOLEAN" => SimaticDataType.BOOLEAN,
            "BYTE" => SimaticDataType.BYTE,
            "USINT" => SimaticDataType.USINT,
            "WORD" => SimaticDataType.WORD,
            "INT" => SimaticDataType.INT,
            "UINT" => SimaticDataType.UINT,
            "DWORD" or "D_WORD" => SimaticDataType.DWORD,
            "DINT" => SimaticDataType.DINT,
            "UDINT" => SimaticDataType.UDINT,
            "LWORD" or "L_WORD" => SimaticDataType.LWORD,
            "REAL" => SimaticDataType.REAL,
            "LREAL" or "L_REAL" => SimaticDataType.LREAL,
            "TIME" or "TIMER" => SimaticDataType.TIMER,
            "STRING" or "WSTRING" => STRING,
            "COUNTER" => SimaticDataType.COUNTER,
            _ => throw new InvalidOperationException($"Unsupported Siemens DB/UDT data type '{value}'. Define a DeviceType with that name for structs, or use a supported primitive type.")
        };
    }

    private static string NormalizeTypeName(string? value) => (value ?? string.Empty).Trim();

    private static string SanitizeBlockName(string? value)
    {
        var chars = (value ?? string.Empty).Select(ch => char.IsLetterOrDigit(ch) || ch == '_' ? ch : '_').ToArray();
        var result = new string(chars).Trim('_');
        return string.IsNullOrWhiteSpace(result) ? "Grafcet_DB" : result;
    }

    private static string SanitizeMemberName(string? value)
    {
        var chars = (value ?? string.Empty).Trim().Select(ch => char.IsLetterOrDigit(ch) || ch == '_' ? ch : '_').ToArray();
        var result = new string(chars).Trim('_');
        if (string.IsNullOrWhiteSpace(result)) return "Member";
        return char.IsDigit(result[0]) ? "_" + result : result;
    }

    private static string ToString(XmlDocument document)
    {
        var settings = new XmlWriterSettings
        {
            Indent = true,
            IndentChars = "  ",
            NewLineChars = Environment.NewLine,
            NewLineHandling = NewLineHandling.Replace,
            OmitXmlDeclaration = false
        };

        using var writer = new StringWriter();
        using var xmlWriter = XmlWriter.Create(writer, settings);
        document.WriteContentTo(xmlWriter);
        xmlWriter.Flush();
        return writer.ToString();
    }
}
