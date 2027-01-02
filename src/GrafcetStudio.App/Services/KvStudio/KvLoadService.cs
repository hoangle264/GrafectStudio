using GrafcetStudio.App.Events;
using Prism.Events;
using System.IO;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>
/// Answers the page's KV_STUDIO messages (docs/DESIGN_KV_LOAD.md): "check" names the open projects, "prepare" saves,
/// backs up and compares, "write" loads the modules the user chose. One at a time, off the UI thread; progress and the
/// answer go back to receiveKvStudio. "openBackup" shows the copy the last "prepare" made.
/// </summary>
public sealed class KvLoadService
{
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.Default,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    private readonly IEventAggregator events;
    private readonly Func<string, Task> send;
    private readonly Func<IReadOnlyList<KvTitle>> openProjects;
    private readonly KvStudioLoader loader;
    private readonly Action<Func<Task>> post;
    private readonly Action showApp;
    private readonly Action<string> showFolder;
    private readonly SemaphoreSlim busy = new(1, 1);
    private volatile string? lastBackup;

    /// <param name="send">Hands one JSON message to the page (receiveKvStudio).</param>
    /// <param name="post">Runs work on the thread that may talk to the page (the UI thread in the app).</param>
    /// <param name="showApp">Brings the app's window back in front of KV STUDIO.</param>
    /// <param name="showFolder">Shows a folder in Explorer.</param>
    public KvLoadService(IEventAggregator events, Func<string, Task> send, Func<IReadOnlyList<KvTitle>> openProjects, KvStudioLoader loader,
        Action<Func<Task>> post, Action showApp, Action<string> showFolder)
    {
        this.events = events;
        this.send = send;
        this.openProjects = openProjects;
        this.loader = loader;
        this.post = post;
        this.showApp = showApp;
        this.showFolder = showFolder;
    }

    public void Init() => events.GetEvent<KvStudioRequestedEvent>().Subscribe(request => _ = HandleAsync(request));

    public async Task HandleAsync(KvStudioPayload request)
    {
        if (request.Action == "openBackup")
        {
            OpenBackup();
            return;
        }
        // The page waits behind an overlay, so a second request only comes from a reload in the middle of a load.
        if (!await busy.WaitAsync(0).ConfigureAwait(false))
        {
            Send(new { kind = "error", message = "Lần nạp trước chưa xong. Đợi một lát rồi thử lại." });
            return;
        }
        try
        {
            var answer = await Task.Run(() => Answer(request)).ConfigureAwait(false);
            if (answer is not null) Send(answer);
        }
        catch (KvFailure ex) { Send(new { kind = "error", message = ex.Message }); }
        catch (Exception ex) { Send(new { kind = "error", message = $"Lỗi khi điều khiển KV STUDIO: {ex.Message}" }); }
        finally
        {
            busy.Release();
            if (request.Action == "write") post(() => { showApp(); return Task.CompletedTask; });
        }
    }

    private object? Answer(KvStudioPayload request)
    {
        void Progress(string text) => Send(new { kind = "progress", text });
        switch (request.Action)
        {
            case "check":
                return new { kind = "projects", projects = openProjects() };
            case "prepare":
                lastBackup = null;
                var plan = loader.Prepare(request.Project, request.Files, request.Backup, Progress);
                lastBackup = plan.Backup;
                return new { kind = "plan", plan };
            case "write":
                return new { kind = "result", result = loader.Write(request.Id, request.Modules, Progress) };
            default:
                return null;
        }
    }

    /// <summary>Only the copy made here: the page names no path.</summary>
    private void OpenBackup()
    {
        var folder = lastBackup;
        if (folder is null || !Directory.Exists(folder))
        {
            Send(new { kind = "notice", message = folder is null ? "Lần này không có bản sao lưu." : $"Không còn bản sao lưu: {folder}" });
            return;
        }
        try { showFolder(folder); }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            Send(new { kind = "notice", message = $"Không mở được thư mục ({ex.Message}): {folder}" });
        }
    }

    private void Send(object message)
    {
        var json = JsonSerializer.Serialize(message, Json);
        post(() => send(json));
    }
}
