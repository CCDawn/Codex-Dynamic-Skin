using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using static CodexDreamSkin.Manager.ManagerUiStyle;

namespace CodexDreamSkin.Manager;

internal sealed class MainForm : Form
{
  private static string DisplayName => ManagerLanguage.ProductName;
  private static string Copy(string chinese, string english) => ManagerLanguage.Text(chinese, english);
  private static readonly Color Success = Color.FromArgb(103, 211, 155);
  private static readonly Color Warning = Color.FromArgb(245, 190, 83);

  private readonly DreamSkinService _service;
  private readonly SettingsStore _settingsStore;
  private readonly WallpaperCatalog _catalog = new();
  private readonly WallpaperEngineImportIndex _workshopIndex = new();
  private readonly AppSettings _settings;
  private readonly CancellationTokenSource _lifetime = new();
  private readonly System.Windows.Forms.Timer _statusTimer = new() { Interval = StatusRefreshPolicy.ForegroundIntervalMilliseconds };
  private readonly System.Windows.Forms.Timer _searchTimer = new() { Interval = 350 };
  private readonly System.Windows.Forms.Timer _cardThumbnailTimer = new() { Interval = 16 };
  private readonly NotifyIcon _trayIcon;
  private readonly Icon _appIcon;
  private readonly Icon _trayGlyph;
  private readonly ToolTip _toolTip = new();

  private readonly Panel _libraryGrid = new();
  private readonly TextBox _searchBox = new();
  private readonly Label _librarySummary = new();
  private readonly Label _statusLabel = new();
  private readonly Panel _statusDot = new();
  private readonly ActionButton _startButton = new(ActionGlyph.Play);
  private readonly ActionButton _importButton = new(ActionGlyph.Add);
  private readonly ActionButton _pauseButton = new(ActionGlyph.Pause);
  private readonly ActionButton _themesButton = new(ActionGlyph.SavedThemes);
  private readonly ActionButton _wallpaperEngineButton = new(ActionGlyph.Workshop);
  private readonly ActionButton _applyButton = new(ActionGlyph.Apply);
  private readonly ActionButton _restoreButton = new(ActionGlyph.Reset);
  private readonly ActionButton _previewTab = new(ActionGlyph.Window);
  private readonly TrackBar _revealSlider = new();
  private readonly Label _revealLabel = new();
  private readonly TrackBar _panelSlider = new();
  private readonly Label _panelLabel = new();
  private readonly ManagerUiStyle.ChoiceButton _performanceSmooth = new();
  private readonly ManagerUiStyle.ChoiceButton _performanceBalanced = new();
  private readonly ManagerUiStyle.ChoiceButton _performanceSaver = new();
  private readonly Label _performanceLabel = new();
  private readonly Label _playbackStatusLabel = new();
  private readonly Label _selectionTitle = new();
  private readonly Label _selectionMeta = new();
  private readonly Label _messageLabel = new();
  private readonly Label _libraryPathLabel = new();
  private readonly CheckBox _autoStartCheckBox = new();
  private readonly ActionButton _languageButton = new(ActionGlyph.Settings) { Enabled = false };
  private readonly ContextMenuStrip _languageMenu = new();
  private readonly WallpaperPreview _preview = new();
  private readonly Panel _previewSlot = new();
  private readonly Label _previewHeading = new();
  private readonly Panel _previewActionsSlot = new();
  private readonly Panel _previewActions = new();
  private readonly ActionButton _designButton = new(ActionGlyph.Adjust);
  private readonly Panel _designTools = new();
  private readonly ComboBox _cropMode = new();
  private readonly TrackBar _cropZoom = new();
  private readonly Label _cropHint = new();
  private readonly ActionButton _resetCrop = new(ActionGlyph.Reset);
  private readonly ActionButton _cancelCrop = new(ActionGlyph.Back);
  private Control[] _appearanceControls = [];
  private Size _previewTarget;
  private bool _usesScreenRatio;
  private Action? _resizePanes;

  private WallpaperItem? _selectedWallpaper;
  private Control? _selectedCard;
  private CancellationTokenSource? _libraryLoad;
  private CancellationTokenSource? _cardThumbnailCancellation;
  private Task<Image?>? _cardThumbnailLoad;
  private readonly HashSet<PictureBox> _cardThumbnailImages = [];
  private readonly HashSet<PictureBox> _failedCardThumbnails = [];
  private readonly Dictionary<string, Panel> _libraryCards = new(StringComparer.OrdinalIgnoreCase);
  private CancellationTokenSource? _selectionLoad;
  private CancellationTokenSource? _scenePreviewLoad;
  private BitmapSource? _sceneCover;
  private string _scenePreviewStatus = string.Empty;
  private WallpaperFraming _savedFraming = WallpaperFraming.Default;
  private WallpaperFraming _draftFraming = WallpaperFraming.Default;
  private bool _framingReady;
  private bool _editingCrop;
  private bool _cropResetRequested;
  private bool _updatingCropTools;
  private bool _busy;
  private bool _allowExit;
  private bool _initializing = true;
  private bool _startingInTray;
  private bool _languageReady;
  private bool _pauseRequested;
  private bool _sceneRestoreInProgress;
  private bool _statusRefreshBackground;
  private string? _displayedSearch;
  private readonly SceneExitCoordinator _sceneExit;

  public LanguagePreference? RequestedLanguage { get; private set; }
  public bool RestoreSceneOnShow { get; init; } = true;
  public string? InitialWallpaperPath { get; init; }
  public string? SelectedWallpaperPath => _selectedWallpaper?.Path;
  public string SearchText
  {
    get => _searchBox.Text;
    init => _searchBox.Text = value;
  }

  public MainForm(DreamSkinService service, SettingsStore settingsStore, bool minimized)
  {
    _service = service;
    _settingsStore = settingsStore;
    _settings = settingsStore.Load();
    _startingInTray = minimized;
    Directory.CreateDirectory(_settings.LibraryPath);

    Text = DisplayName;
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Canvas;
    ForeColor = TextPrimary;
    Font = new Font("Segoe UI Variable Text", 10f, FontStyle.Regular, GraphicsUnit.Point);
    DoubleBuffered = true;
    _appIcon = LoadBrandIcon(32);
    _trayGlyph = LoadBrandIcon(16);
    Icon = _appIcon;
    SetDarkTitleBar(Handle);

    SuspendLayout();
    BuildLayout();
    ApplyHighDpiScaling();
    var (minimumSize, initialSize) = ManagerLayout.WindowSizes(Screen.FromControl(this).WorkingArea.Size, DeviceDpi);
    MinimumSize = minimumSize;
    Size = initialSize;
    _service.ConfirmCodexRestart = ConfirmCodexRestart;
    _trayIcon = BuildTrayIcon();
    _sceneExit = new SceneExitCoordinator(
      hasActiveScene: () => _service.HasActiveSceneStream,
      isBusy: () => _busy || _sceneRestoreInProgress,
      promptAsync: () => Task.FromResult(PromptSceneExitChoice()),
      stopSceneAsync: StopActiveSceneForExitAsync,
      hideToTray: HideManagerForSceneExit,
      exit: () =>
      {
        _allowExit = true;
        Application.Exit();
      },
      reportFailure: exception =>
      {
        ShowError(exception);
        RefreshStatus();
      },
      reportBusy: () => _trayIcon.ShowBalloonTip(
        1800,
        DisplayName,
        SceneExitPolicy.BusyNotification,
        ToolTipIcon.Info),
      lifetimeToken: _lifetime.Token);
    _statusTimer.Tick += (_, _) =>
    {
      RefreshStatus();
      if (Visible && _editingCrop)
      {
        UpdatePreviewTarget();
      }
    };
    Activated += (_, _) => UpdatePreviewTarget();
    _searchTimer.Tick += async (_, _) =>
    {
      _searchTimer.Stop();
      await ReloadLibraryAsync();
    };

    _cardThumbnailTimer.Tick += async (_, _) =>
    {
      _cardThumbnailTimer.Stop();
      await LoadCardThumbnailsAsync();
    };

    Shown += async (_, _) =>
    {
      _autoStartCheckBox.Checked = AutoStartManager.IsEnabled();
      _initializing = false;
      if (RestoreSceneOnShow)
      {
        _sceneRestoreInProgress = true;
        try
        {
          await _service.RestoreActiveSceneAsync(_lifetime.Token);
        }
        catch (OperationCanceledException exception)
        {
          ShowMessage(exception.Message, false);
        }
        catch (Exception exception)
        {
          ShowError(exception);
        }
        finally
        {
          _sceneRestoreInProgress = false;
        }
      }
      RefreshStatus();
      await ReloadLibraryAsync(forceRefresh: true);
      if (IsDisposed)
      {
        return;
      }
      if (InitialWallpaperPath is { } path && _libraryGrid.Controls.Cast<Control>().FirstOrDefault(
          control => control.Tag is WallpaperItem item && StringComparer.OrdinalIgnoreCase.Equals(item.Path, path)) is { Tag: WallpaperItem selected } card)
      {
        SelectWallpaper(selected, card, showPreview: false);
      }
      _statusTimer.Start();
      _statusRefreshBackground = StatusRefreshPolicy.IsBackground(
        Visible, WindowState == FormWindowState.Minimized);
      _statusTimer.Interval = StatusRefreshPolicy.IntervalMilliseconds(
        Visible, WindowState == FormWindowState.Minimized);
      _languageReady = true;
      _languageButton.Enabled = !_busy && !_editingCrop;
      if (minimized)
      {
        Hide();
        _startingInTray = false;
      }
    };
    FormClosing += OnFormClosing;
  }

  protected override void Dispose(bool disposing)
  {
    if (disposing && !IsDisposed)
    {
      _lifetime.Cancel();
      _libraryLoad?.Cancel();
      CancelSelectionPreview();
      _statusTimer.Dispose();
      _searchTimer.Dispose();
      _cardThumbnailTimer.Dispose();
      _cardThumbnailCancellation?.Cancel();
      if (_cardThumbnailLoad is { } pendingThumbnail)
      {
        // The UI message loop may exit before the await resumes.
        _cardThumbnailLoad = null;
        _ = pendingThumbnail.ContinueWith(
          static completed => completed.Result?.Dispose(),
          CancellationToken.None,
          TaskContinuationOptions.OnlyOnRanToCompletion | TaskContinuationOptions.ExecuteSynchronously,
          TaskScheduler.Default);
      }
      _cardThumbnailCancellation?.Dispose();
      ClearCardThumbnails();
      _toolTip.Dispose();
      _languageMenu.Dispose();
      var trayMenu = _trayIcon.ContextMenuStrip;
      _trayIcon.Dispose();
      trayMenu?.Dispose();
      _trayGlyph.Dispose();
      _appIcon.Dispose();
      _lifetime.Dispose();
      _libraryLoad?.Dispose();
    }
    base.Dispose(disposing);
  }

  protected override void OnVisibleChanged(EventArgs e)
  {
    base.OnVisibleChanged(e);
    ScheduleCardThumbnails();
    UpdateStatusRefreshMode();
  }

  protected override void OnResize(EventArgs e)
  {
    base.OnResize(e);
    ScheduleCardThumbnails();
    UpdateStatusRefreshMode();
  }

  protected override void OnActivated(EventArgs e)
  {
    base.OnActivated(e);
    UpdateStatusRefreshMode();
  }

  protected override bool ProcessCmdKey(ref Message message, Keys keyData)
  {
    if (keyData == Keys.Escape && _editingCrop && !_busy && !_cropMode.DroppedDown)
    {
      EndCrop();
      return true;
    }
    return base.ProcessCmdKey(ref message, keyData);
  }

  private void BuildLayout()
  {
    var header = new Panel
    {
      Dock = DockStyle.Top,
      Height = 88,
      BackColor = Surface,
      Padding = new Padding(20, 6, 16, 8),
    };
    var headerTable = new TableLayoutPanel
    {
      Dock = DockStyle.Fill,
      ColumnCount = 3,
      RowCount = 2,
      BackColor = Surface,
    };
    headerTable.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 18));
    headerTable.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
    headerTable.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 158));
    headerTable.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
    headerTable.RowStyles.Add(new RowStyle(SizeType.Percent, 50));

    var brand = CreateLabel(DisplayName, 20f, FontStyle.Bold, TextPrimary);
    brand.Dock = DockStyle.Fill;
    brand.Margin = new Padding(0);
    brand.TextAlign = ContentAlignment.MiddleLeft;
    brand.AutoEllipsis = true;
    headerTable.Controls.Add(brand, 0, 0);
    headerTable.SetColumnSpan(brand, 2);

    _statusDot.Size = new Size(10, 10);
    _statusDot.BackColor = Warning;
    _statusDot.Anchor = AnchorStyles.Left;
    headerTable.Controls.Add(_statusDot, 0, 1);

    _statusLabel.AutoSize = false;
    _statusLabel.Dock = DockStyle.Fill;
    _statusLabel.ForeColor = TextMuted;
    _statusLabel.TextAlign = ContentAlignment.MiddleLeft;
    _statusLabel.Margin = new Padding(0);
    _statusLabel.Text = Copy("正在读取状态\r\n当前壁纸：正在读取", "Reading status\r\nCurrent wallpaper: Loading");
    _statusLabel.AutoEllipsis = true;
    _statusLabel.AccessibleName = Copy("Codex 和动态壁纸运行状态", "Codex and wallpaper status");
    headerTable.Controls.Add(_statusLabel, 1, 1);

    ConfigureButton(_startButton, Copy("启动 / 重新应用", "Start / Reapply"), true);
    _startButton.Size = new Size(150, 42);
    _startButton.Anchor = AnchorStyles.None;
    _startButton.AccessibleName = Copy("启动或重新应用 Codex 动态壁纸", "Start or reapply Codex Dynamic Skin");
    _startButton.Click += async (_, _) => await RunOperationAsync(
      Copy("正在启动 Codex 动态壁纸…", "Starting Codex Dynamic Skin…"),
      () => _service.StartAsync(_lifetime.Token),
      Copy("Codex 动态壁纸已启动。", "Codex Dynamic Skin has started."));
    headerTable.Controls.Add(_startButton, 2, 0);
    headerTable.SetRowSpan(_startButton, 2);

    header.Controls.Add(headerTable);
    EnableDoubleBuffering(headerTable);

    var sidebar = new Panel
    {
      Dock = DockStyle.Fill,
      Margin = new Padding(0),
      BackColor = Surface,
      Padding = new Padding(16, 18, 16, 12),
    };
    var left = new Panel
    {
      Dock = DockStyle.Fill,
      AutoScroll = true,
      BackColor = Surface,
    };
    var libraryHeading = CreateLabel(Copy("壁纸库", "Wallpaper library"), 10f, FontStyle.Bold, TextMuted);
    libraryHeading.Dock = DockStyle.Top;
    libraryHeading.Height = 28;
    left.Controls.Add(libraryHeading);

    _libraryPathLabel.Dock = DockStyle.Top;
    _libraryPathLabel.Height = 58;
    _libraryPathLabel.ForeColor = TextPrimary;
    _libraryPathLabel.Text = CompactPath(_settings.LibraryPath);
    _libraryPathLabel.AutoEllipsis = true;
    _libraryPathLabel.AccessibleName = Copy("当前壁纸库路径", "Current wallpaper library path");
    _toolTip.SetToolTip(_libraryPathLabel, _settings.LibraryPath);
    left.Controls.Add(_libraryPathLabel);
    left.Controls.SetChildIndex(_libraryPathLabel, 0);

    ConfigureButton(_importButton, Copy("添加壁纸", "Add wallpaper"), true);
    _importButton.Dock = DockStyle.Top;
    _importButton.Height = 40;
    _importButton.AccessibleName = Copy("添加图片或视频壁纸", "Add an image or video wallpaper");
    _importButton.Click += async (_, _) => await ImportWallpapersAsync();
    left.Controls.Add(_importButton);
    left.Controls.SetChildIndex(_importButton, 0);

    var chooseFolderButton = new ActionButton(ActionGlyph.ChangeLibrary);
    ConfigureButton(chooseFolderButton, Copy("更换壁纸库", "Change library"), false);
    chooseFolderButton.Dock = DockStyle.Top;
    chooseFolderButton.Height = 38;
    chooseFolderButton.Click += async (_, _) => await ChooseLibraryAsync();
    left.Controls.Add(chooseFolderButton);
    left.Controls.SetChildIndex(chooseFolderButton, 0);

    var openFolderButton = new ActionButton(ActionGlyph.OpenFolder);
    ConfigureButton(openFolderButton, Copy("打开文件夹", "Open folder"), false);
    openFolderButton.Dock = DockStyle.Top;
    openFolderButton.Height = 38;
    openFolderButton.Margin = new Padding(0, 8, 0, 0);
    openFolderButton.Click += (_, _) => OpenLibraryFolder();
    left.Controls.Add(openFolderButton);
    left.Controls.SetChildIndex(openFolderButton, 0);

    var actionsHeading = CreateLabel(Copy("控制", "Controls"), 10f, FontStyle.Bold, TextMuted);
    actionsHeading.Dock = DockStyle.Top;
    actionsHeading.Height = 44;
    actionsHeading.Padding = new Padding(0, 18, 0, 0);
    left.Controls.Add(actionsHeading);
    left.Controls.SetChildIndex(actionsHeading, 0);

    ConfigureButton(_pauseButton, Copy("暂停皮肤", "Pause skin"), false);
    _pauseButton.Dock = DockStyle.Top;
    _pauseButton.Height = 38;
    _pauseButton.Click += async (_, _) =>
    {
      var nextPaused = !_pauseRequested;
      await RunOperationAsync(
        nextPaused ? Copy("正在暂停皮肤…", "Pausing skin…") : Copy("正在恢复皮肤…", "Resuming skin…"),
        () => _service.SetPausedAsync(nextPaused, _lifetime.Token),
        nextPaused ? Copy("皮肤已暂停。", "Skin paused.") : Copy("皮肤已恢复。", "Skin resumed."));
    };
    left.Controls.Add(_pauseButton);
    left.Controls.SetChildIndex(_pauseButton, 0);

    ConfigureButton(_themesButton, Copy("已保存主题", "Saved themes"), false);
    _themesButton.Dock = DockStyle.Top;
    _themesButton.Height = 38;
    _themesButton.AccessibleName = Copy("管理已保存主题", "Manage saved themes");
    _themesButton.Click += (_, _) => ShowSavedThemes();
    left.Controls.Add(_themesButton);
    left.Controls.SetChildIndex(_themesButton, 0);

    ConfigureButton(_wallpaperEngineButton, "Wallpaper Engine", false);
    _wallpaperEngineButton.Dock = DockStyle.Top;
    _wallpaperEngineButton.Height = 38;
    _wallpaperEngineButton.AccessibleName = Copy("选择本机已下载的 Wallpaper Engine 视频", "Choose a locally downloaded Wallpaper Engine video");
    _wallpaperEngineButton.Click += async (_, _) => await ShowWallpaperEngineAsync();
    left.Controls.Add(_wallpaperEngineButton);
    left.Controls.SetChildIndex(_wallpaperEngineButton, 0);

    ConfigureButton(_restoreButton, Copy("恢复官方外观", "Restore Codex"), false, danger: true);
    _restoreButton.Dock = DockStyle.Top;
    _restoreButton.Height = 38;
    _restoreButton.Click += async (_, _) => await RestoreAsync();
    left.Controls.Add(_restoreButton);
    left.Controls.SetChildIndex(_restoreButton, 0);

    ConfigureButton(_languageButton, "Language / 语言", false);
    _languageButton.Dock = DockStyle.Top;
    _languageButton.Height = 38;
    _languageButton.Click += (_, _) => ShowLanguageMenu();
    left.Controls.Add(_languageButton);
    left.Controls.SetChildIndex(_languageButton, 0);

    _autoStartCheckBox.Dock = DockStyle.Bottom;
    _autoStartCheckBox.Height = 42;
    _autoStartCheckBox.Text = Copy("开机启动管理器", "Start manager at sign-in");
    _autoStartCheckBox.ForeColor = TextMuted;
    _autoStartCheckBox.FlatStyle = FlatStyle.Flat;
    _autoStartCheckBox.CheckedChanged += (_, _) =>
    {
      if (_initializing)
      {
        return;
      }
      try
      {
        AutoStartManager.SetEnabled(_autoStartCheckBox.Checked);
        _settings.StartWithWindows = _autoStartCheckBox.Checked;
        _settingsStore.Save(_settings);
        ShowMessage(_autoStartCheckBox.Checked ? Copy("已开启开机启动。", "The manager will start at sign-in.") : Copy("已关闭开机启动。", "Start at sign-in is off."), false);
      }
      catch (Exception exception)
      {
        ShowError(exception);
      }
    };
    sidebar.Controls.Add(left);
    sidebar.Controls.Add(_autoStartCheckBox);
    EnableDoubleBuffering(left);

    var preview = BuildPreviewPanel();
    var library = BuildLibraryPanel();

    var rootPane = new TableLayoutPanel
    {
      Dock = DockStyle.Fill,
      ColumnCount = 3,
      RowCount = 1,
      BackColor = Canvas,
    };
    var sidebarColumn = new ColumnStyle(SizeType.Absolute, 224);
    var previewColumn = new ColumnStyle(SizeType.Absolute, 352);
    rootPane.ColumnStyles.Add(sidebarColumn);
    rootPane.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
    rootPane.ColumnStyles.Add(previewColumn);
    rootPane.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    rootPane.Controls.Add(sidebar, 0, 0);
    rootPane.Controls.Add(library, 1, 0);
    rootPane.Controls.Add(preview, 2, 0);
    EnableDoubleBuffering(rootPane);

    var compactNavigation = new TableLayoutPanel
    {
      Dock = DockStyle.Top,
      Height = 42,
      ColumnCount = 3,
      RowCount = 1,
      Padding = new Padding(12, 0, 12, 2),
      BackColor = Surface,
      AccessibleName = Copy("管理器区域", "Manager sections"),
      Visible = false,
    };
    compactNavigation.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    var tabs = new[] { new ActionButton(ActionGlyph.Settings), new ActionButton(ActionGlyph.Workshop), _previewTab };
    var tabNames = new[] { Copy("壁纸库与控制", "Library controls"), Copy("我的壁纸", "My wallpapers"), Copy("预览与应用", "Preview and apply") };
    var activePane = 1;
    var resizingPanes = false;
    for (var index = 0; index < tabs.Length; index++)
    {
      var pane = index;
      var tab = tabs[index];
      ConfigureButton(tab, tabNames[index], false);
      tab.Dock = DockStyle.Fill;
      tab.Click += (_, _) =>
      {
        activePane = pane;
        ResizeSidePanes();
      };
      compactNavigation.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 1));
      compactNavigation.Controls.Add(tab, index, 0);
    }

    void ResizeSidePanes()
    {
      if (resizingPanes)
      {
        return;
      }
      resizingPanes = true;
      rootPane.SuspendLayout();
      try
      {
        var width = rootPane.ClientSize.Width;
        var dpi = rootPane.DeviceDpi;
        var compact = ManagerLayout.UsesCompactPanes(width, dpi);
        var (sidebarWidth, previewWidth) = ManagerLayout.SidePaneWidths(width, dpi);
        compactNavigation.Visible = compact && !_editingCrop;
        sidebar.Visible = !_editingCrop && (!compact || activePane == 0);
        library.Visible = !_editingCrop && (!compact || activePane == 1);
        preview.Visible = _editingCrop || !compact || activePane == 2;
        sidebarColumn.Width = _editingCrop ? 0 : compact ? (activePane == 0 ? width : 0) : sidebarWidth;
        previewColumn.Width = _editingCrop ? width : compact ? (activePane == 2 ? width : 0) : previewWidth;
        for (var index = 0; index < tabs.Length; index++)
        {
          var active = index == activePane;
          ApplyToggle(tabs[index], active);
          tabs[index].AccessibleDescription = active ? Copy("当前区域", "Current section") : null;
        }
      }
      finally
      {
        rootPane.ResumeLayout(true);
        resizingPanes = false;
      }
    }
    rootPane.Resize += (_, _) => ResizeSidePanes();
    rootPane.DpiChangedAfterParent += (_, _) => ResizeSidePanes();
    _resizePanes = ResizeSidePanes;

    Controls.Add(rootPane);
    Controls.Add(compactNavigation);
    Controls.Add(header);
  }

  private void ApplyHighDpiScaling()
  {
    // Assign AutoScaleDimensions AFTER every child exists: the assignment arms
    // required-scaling, and the next layout pass scales the whole tree by
    // CurrentAutoScaleDimensions / AutoScaleDimensions (2.0 at 200% DPI).
    // Assigning it while the form is empty would consume the flag and leave
    // every control unscaled.
    AutoScaleMode = AutoScaleMode.Dpi;
    AutoScaleDimensions = new SizeF(96F, 96F);
    ResumeLayout(false);
    PerformLayout();
  }

  private Control BuildLibraryPanel()
  {
    var panel = new Panel
    {
      Dock = DockStyle.Fill,
      Margin = new Padding(0),
      BackColor = Canvas,
      Padding = new Padding(20, 18, 12, 12),
    };
    var top = new Panel { Dock = DockStyle.Top, Height = 100, BackColor = Canvas };
    var title = CreateLabel(Copy("我的壁纸", "My wallpapers"), 17f, FontStyle.Bold, TextPrimary);
    title.Dock = DockStyle.Top;
    title.Height = 34;
    _librarySummary.Dock = DockStyle.Top;
    _librarySummary.Height = 26;
    _librarySummary.ForeColor = TextMuted;
    _librarySummary.AutoEllipsis = true;
    _librarySummary.Text = Copy("正在读取…", "Loading…");

    var searchField = new Panel
    {
      Dock = DockStyle.Top,
      Height = 34,
      BackColor = SurfaceRaised,
      Padding = new Padding(9, 6, 9, 0),
      BorderStyle = BorderStyle.FixedSingle,
    };
    _searchBox.PlaceholderText = Copy("搜索壁纸…", "Search wallpapers…");
    _searchBox.BorderStyle = BorderStyle.None;
    _searchBox.BackColor = SurfaceRaised;
    _searchBox.ForeColor = TextPrimary;
    _searchBox.Dock = DockStyle.Top;
    _searchBox.AccessibleName = Copy("搜索壁纸", "Search wallpapers");
    _searchBox.TextChanged += (_, _) =>
    {
      if (_initializing)
      {
        return;
      }
      _searchTimer.Stop();
      _searchTimer.Start();
    };
    searchField.Controls.Add(_searchBox);
    searchField.Click += (_, _) => _searchBox.Focus();
    top.Controls.Add(searchField);
    top.Controls.Add(_librarySummary);
    top.Controls.Add(title);

    _libraryGrid.Dock = DockStyle.Fill;
    _libraryGrid.AutoScroll = true;
    _libraryGrid.BackColor = Canvas;
    _libraryGrid.AccessibleName = Copy("壁纸列表", "Wallpaper list");
    _libraryGrid.Resize += (_, _) => LayoutLibraryCards();
    _libraryGrid.Scroll += (_, _) => ScheduleCardThumbnails();
    _libraryGrid.MouseWheel += (_, _) => ScheduleCardThumbnails();
    _libraryGrid.VisibleChanged += (_, _) => ScheduleCardThumbnails();
    _libraryGrid.DpiChangedAfterParent += (_, _) =>
    {
      _cardThumbnailCancellation?.Cancel();
      ClearCardThumbnails();
      LayoutLibraryCards();
    };
    EnableDoubleBuffering(_libraryGrid);
    panel.Controls.Add(_libraryGrid);
    panel.Controls.Add(top);
    return panel;
  }

  private Control BuildPreviewPanel()
  {
    var previewPane = new Panel
    {
      Dock = DockStyle.Fill,
      Margin = new Padding(0),
      BackColor = Surface,
      Padding = new Padding(16, 18, 16, 10),
    };
    var panel = new Panel
    {
      Dock = DockStyle.Fill,
      AutoScroll = true,
      BackColor = Surface,
    };
    _previewHeading.Text = Copy("预览与应用", "Preview and apply");
    _previewHeading.Font = new Font(Font.FontFamily, 15f, FontStyle.Bold);
    _previewHeading.ForeColor = TextPrimary;
    _previewHeading.Dock = DockStyle.Top;
    _previewHeading.Height = 36;

    _previewSlot.Dock = DockStyle.Top;
    _previewSlot.Height = 170;
    _previewSlot.Controls.Add(_preview);
    panel.Controls.Add(_previewSlot);
    _previewActionsSlot.Dock = DockStyle.Top;
    _previewActionsSlot.Controls.Add(_previewActions);
    panel.Controls.Add(_previewActionsSlot);
    panel.Controls.SetChildIndex(_previewActionsSlot, 0);
    panel.Resize += (_, _) => ResizePreview();
    _previewSlot.Resize += (_, _) => ResizePreview();
    _previewActionsSlot.Resize += (_, _) => ResizePreview();
    panel.DpiChangedAfterParent += (_, _) => UpdatePreviewTarget();
    _preview.MediaChanged += UpdateCropTools;
    _preview.FramingDragged += framing =>
    {
      _draftFraming = framing;
      _preview.SetFraming(_draftFraming, _editingCrop);
    };

    _selectionTitle.Dock = DockStyle.Top;
    _selectionTitle.Height = 40;
    _selectionTitle.Padding = new Padding(0, 10, 0, 0);
    _selectionTitle.Font = new Font(Font.FontFamily, 12f, FontStyle.Bold);
    _selectionTitle.ForeColor = TextPrimary;
    _selectionTitle.Text = Copy("请选择一张壁纸", "Select a wallpaper");
    _selectionTitle.AutoEllipsis = true;

    _selectionMeta.Dock = DockStyle.Top;
    _selectionMeta.Height = 32;
    _selectionMeta.ForeColor = TextMuted;
    _selectionMeta.AutoEllipsis = true;
    _selectionMeta.Text = Copy("支持 PNG、JPEG、WebP、MP4、WebM", "PNG, JPEG, WebP, MP4, WebM");

    var cropControls = BuildCropTools();

    ConfigureButton(_applyButton, Copy("应用到 Codex", "Apply to Codex"), true);
    _applyButton.Dock = DockStyle.Top;
    _applyButton.Height = 44;
    _applyButton.TabIndex = 2;
    _applyButton.Enabled = false;
    _applyButton.Click += async (_, _) => await ApplySelectedAsync();
    _previewActions.Controls.AddRange([_applyButton, cropControls, _designButton, _selectionMeta, _selectionTitle]);

    var revealHeading = CreateLabel(Copy("主题透明度 · 壁纸浓度", "Wallpaper visibility"), 10f, FontStyle.Bold, TextMuted);
    revealHeading.Dock = DockStyle.Top;
    revealHeading.Height = 34;
    revealHeading.Padding = new Padding(0, 10, 0, 0);
    panel.Controls.Add(revealHeading);
    panel.Controls.SetChildIndex(revealHeading, 0);

    _revealLabel.Dock = DockStyle.Top;
    _revealLabel.Height = 24;
    _revealLabel.ForeColor = TextPrimary;
    _revealLabel.AutoEllipsis = true;
    _revealLabel.Text = Copy("100% · 完全透明（原始壁纸）", "100% · Full wallpaper");
    panel.Controls.Add(_revealLabel);
    panel.Controls.SetChildIndex(_revealLabel, 0);

    _revealSlider.Dock = DockStyle.Top;
    _revealSlider.AutoSize = false;
    _revealSlider.Height = 36;
    _revealSlider.Minimum = 0;
    _revealSlider.Maximum = 100;
    _revealSlider.Value = 100;
    _revealSlider.TickFrequency = 10;
    _revealSlider.SmallChange = 5;
    _revealSlider.LargeChange = 10;
    _revealSlider.AccessibleName = Copy("主题透明度，壁纸浓度：零为壁纸不透出，一百为完全显示原始壁纸", "Wallpaper visibility: zero hides the wallpaper and one hundred shows it in full");
    _revealSlider.Scroll += (_, _) => UpdateRevealLabel();
    _revealSlider.MouseUp += async (_, _) => await CommitRevealAsync();
    _revealSlider.KeyUp += async (_, _) => await CommitRevealAsync();
    panel.Controls.Add(_revealSlider);
    panel.Controls.SetChildIndex(_revealSlider, 0);

    var panelHeading = CreateLabel(Copy("面板透明度 · 界面磨玻璃", "Panel transparency"), 10f, FontStyle.Bold, TextMuted);
    panelHeading.Dock = DockStyle.Top;
    panelHeading.Height = 34;
    panelHeading.Padding = new Padding(0, 10, 0, 0);
    panel.Controls.Add(panelHeading);
    panel.Controls.SetChildIndex(panelHeading, 0);

    _panelLabel.Dock = DockStyle.Top;
    _panelLabel.Height = 24;
    _panelLabel.ForeColor = TextPrimary;
    _panelLabel.AutoEllipsis = true;
    _panelLabel.Text = Copy("未自定义 · 默认磨玻璃", "Default frosted panels");
    panel.Controls.Add(_panelLabel);
    panel.Controls.SetChildIndex(_panelLabel, 0);

    _panelSlider.Dock = DockStyle.Top;
    _panelSlider.AutoSize = false;
    _panelSlider.Height = 36;
    _panelSlider.Minimum = 0;
    _panelSlider.Maximum = 100;
    _panelSlider.Value = 30;
    _panelSlider.TickFrequency = 10;
    _panelSlider.SmallChange = 5;
    _panelSlider.LargeChange = 10;
    _panelSlider.AccessibleName = Copy("面板透明度，界面磨玻璃浓度：零为面板最实，一百为面板最透", "Panel transparency: zero is the most opaque and one hundred is the most transparent");
    _panelSlider.Scroll += (_, _) => UpdatePanelLabel();
    _panelSlider.MouseUp += async (_, _) => await CommitPanelTransparencyAsync();
    _panelSlider.KeyUp += async (_, _) => await CommitPanelTransparencyAsync();
    panel.Controls.Add(_panelSlider);
    panel.Controls.SetChildIndex(_panelSlider, 0);

    var performanceHeading = CreateLabel(Copy("性能档位 · 保留画面效果", "Performance mode"), 10f, FontStyle.Bold, TextMuted);
    performanceHeading.Dock = DockStyle.Top;
    performanceHeading.Height = 36;
    performanceHeading.Padding = new Padding(0, 12, 0, 0);
    panel.Controls.Add(performanceHeading);
    panel.Controls.SetChildIndex(performanceHeading, 0);

    var performanceChoices = new TableLayoutPanel
    {
      Dock = DockStyle.Top,
      Height = 38,
      ColumnCount = 3,
      RowCount = 1,
      BackColor = Surface,
      Margin = new Padding(0),
      Padding = new Padding(0),
      AccessibleName = Copy("性能档位选择", "Performance mode selection"),
    };
    performanceChoices.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    for (var column = 0; column < 3; column++)
    {
      performanceChoices.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 33.333f));
    }
    var performanceChoicesMap = new[]
    {
      (_performanceSmooth, PerformanceMode.Smooth),
      (_performanceBalanced, PerformanceMode.Balanced),
      (_performanceSaver, PerformanceMode.Saver),
    };
    for (var index = 0; index < performanceChoicesMap.Length; index++)
    {
      var (choice, selectedMode) = performanceChoicesMap[index];
      var option = PerformanceModePolicy.OptionFor(selectedMode);
      choice.Dock = DockStyle.Fill;
      choice.Margin = new Padding(index == 0 ? 0 : 3, 0, index == 2 ? 0 : 3, 0);
      choice.TabIndex = 4 + index;
      choice.Text = Copy(option.ChineseLabel, option.EnglishLabel);
      choice.AccessibleName = Copy($"性能档位：{option.ChineseLabel}", $"Performance mode: {option.EnglishLabel}");
      choice.AccessibleDescription = Copy(option.ChineseDescription, option.EnglishDescription);
      choice.Click += async (_, _) => await CommitPerformanceModeAsync(selectedMode);
      choice.KeyDown += (_, args) => HandlePerformanceChoiceKeyDown(selectedMode, args);
      performanceChoices.Controls.Add(choice, index, 0);
    }
    panel.Controls.Add(performanceChoices);
    panel.Controls.SetChildIndex(performanceChoices, 0);

    _performanceLabel.Dock = DockStyle.Top;
    _performanceLabel.Height = 56;
    _performanceLabel.ForeColor = TextMuted;
    _performanceLabel.Font = new Font("Segoe UI Variable Text", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
    _performanceLabel.AutoEllipsis = false;
    panel.Controls.Add(_performanceLabel);
    panel.Controls.SetChildIndex(_performanceLabel, 0);
    _playbackStatusLabel.Dock = DockStyle.Top;
    _playbackStatusLabel.Height = 48;
    _playbackStatusLabel.ForeColor = TextPrimary;
    _playbackStatusLabel.Font = new Font("Segoe UI Variable Text", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
    _playbackStatusLabel.AutoEllipsis = true;
    _playbackStatusLabel.AccessibleName = Copy("目标与实测运行状态", "Target and measured playback status");
    _playbackStatusLabel.Text = PlaybackStatusPolicy.Display(_service.PerformanceMode, null, null);
    panel.Controls.Add(_playbackStatusLabel);
    panel.Controls.SetChildIndex(_playbackStatusLabel, 0);
    _appearanceControls = [revealHeading, _revealLabel, _revealSlider, panelHeading, _panelLabel, _panelSlider,
      performanceHeading, performanceChoices, _performanceLabel, _playbackStatusLabel];

    _messageLabel.Dock = DockStyle.Bottom;
    _messageLabel.Height = 42;
    _messageLabel.ForeColor = TextMuted;
    _messageLabel.TextAlign = ContentAlignment.MiddleLeft;
    _messageLabel.AutoEllipsis = true;
    _messageLabel.Text = Copy("选择壁纸后可直接应用。", "Select a wallpaper to apply it.");
    _toolTip.SetToolTip(_messageLabel, _messageLabel.Text);
    previewPane.Controls.Add(panel);
    previewPane.Controls.Add(_messageLabel);
    previewPane.Controls.Add(_previewHeading);
    EnableDoubleBuffering(panel);
    UpdatePerformanceModeControls(_service.PerformanceMode);
    UpdatePreviewTarget();
    UpdateCropTools();
    return previewPane;
  }

  private Control BuildCropTools()
  {
    ConfigureButton(_designButton, Copy("调整画面", "Adjust framing"), false);
    _designButton.Dock = DockStyle.Top;
    _designButton.Height = 40;
    _designButton.Click += async (_, _) => await BeginCropAsync();

    _designTools.Dock = DockStyle.Top;
    _designTools.Height = 142;
    _designTools.TabIndex = 1;
    _designTools.Visible = false;
    _cropMode.Dock = DockStyle.Top;
    _cropMode.DropDownStyle = ComboBoxStyle.DropDownList;
    _cropMode.BackColor = SurfaceRaised;
    _cropMode.ForeColor = TextPrimary;
    _cropMode.AccessibleName = Copy("画面显示方式", "Wallpaper fit");
    _cropMode.Items.AddRange([Copy("填满窗口", "Fill window"), Copy("完整显示", "Fit entire wallpaper")]);
    _cropMode.SelectedIndexChanged += (_, _) =>
    {
      if (!_updatingCropTools)
      {
        _draftFraming = (_draftFraming with { Mode = _cropMode.SelectedIndex == 1 ? "contain" : "cover" }).Normalize();
        UpdateCropTools();
      }
    };

    _cropHint.Dock = DockStyle.Top;
    _cropHint.Height = 40;
    _cropHint.ForeColor = TextMuted;
    _cropHint.TextAlign = ContentAlignment.MiddleLeft;
    _cropZoom.Dock = DockStyle.Top;
    _cropZoom.TabIndex = 1;
    _cropZoom.AutoSize = false;
    _cropZoom.Height = 32;
    _cropZoom.Minimum = 100;
    _cropZoom.Maximum = 300;
    _cropZoom.TickFrequency = 50;
    _cropZoom.SmallChange = 5;
    _cropZoom.LargeChange = 25;
    _cropZoom.AccessibleName = Copy("缩放，100% 到 300%", "Zoom, 100% to 300%");
    _cropZoom.ValueChanged += (_, _) =>
    {
      if (!_updatingCropTools)
      {
        _draftFraming = _draftFraming with { Zoom = _cropZoom.Value / 100d };
        UpdateCropTools();
      }
    };

    var actions = new TableLayoutPanel { Dock = DockStyle.Top, Height = 40, ColumnCount = 2, RowCount = 1, TabIndex = 2 };
    actions.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
    actions.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
    actions.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    ConfigureButton(_resetCrop, Copy("重置画面", "Reset"), false);
    _resetCrop.AccessibleName = Copy("重置画面", "Reset framing");
    _resetCrop.Dock = DockStyle.Fill;
    _resetCrop.Click += (_, _) =>
    {
      _draftFraming = WallpaperFraming.Default;
      _cropResetRequested = true;
      UpdateCropTools();
    };
    ConfigureButton(_cancelCrop, Copy("取消", "Cancel"), false);
    _cancelCrop.AccessibleName = Copy("取消并返回", "Cancel and return");
    _cancelCrop.Dock = DockStyle.Fill;
    _cancelCrop.TabIndex = 1;
    _cancelCrop.Click += (_, _) => EndCrop();
    actions.Controls.Add(_resetCrop, 0, 0);
    actions.Controls.Add(_cancelCrop, 1, 0);
    _designTools.Controls.AddRange([actions, _cropZoom, _cropHint, _cropMode]);
    return _designTools;
  }

  private void UpdatePreviewTarget()
  {
    var target = CodexClientViewport.Find();
    _usesScreenRatio = target.IsEmpty;
    _previewTarget = _usesScreenRatio ? Screen.FromControl(this).WorkingArea.Size : target;
    ResizePreview();
    if (_editingCrop)
    {
      UpdateCropHint();
    }
  }

  private void ResizePreview()
  {
    if (_previewSlot.Parent is not Panel panel)
    {
      return;
    }
    var size = new Size(_previewSlot.ClientSize.Width, panel.ClientSize.Height);
    var bounds = ManagerLayout.PreviewBounds(size, panel.DeviceDpi, _previewTarget, design: _editingCrop);
    if (!bounds.IsEmpty)
    {
      _previewSlot.Height = bounds.Height;
      _preview.Bounds = bounds;
    }
    var actionsWidth = _previewActionsSlot.ClientSize.Width;
    if (_editingCrop)
    {
      actionsWidth = Math.Min(actionsWidth, ScalePx(560, panel.DeviceDpi / 96f));
    }
    var actionsHeight = _selectionTitle.Height + _selectionMeta.Height + _applyButton.Height +
      (_editingCrop ? _designTools.Height : _designButton.Height);
    _previewActionsSlot.Height = actionsHeight;
    _previewActions.Bounds = new Rectangle(
      (_previewActionsSlot.ClientSize.Width - actionsWidth) / 2, 0, actionsWidth, actionsHeight);
  }

  private async Task ReloadLibraryAsync(bool forceRefresh = false, bool refreshImports = false)
  {
    _libraryLoad?.Cancel();
    _libraryLoad?.Dispose();
    _libraryLoad = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token);
    var token = _libraryLoad.Token;
    _librarySummary.Text = Copy("正在读取壁纸库…", "Loading wallpaper library…");
    try
    {
      var search = _searchBox.Text;
      var workshopLoad = _workshopIndex.LoadAsync(
        _settings.WallpaperEngineImports, forceRefresh || refreshImports, _lifetime.Token);
      var libraryItems = await _catalog.LoadIndexAsync(_settings.LibraryPath, forceRefresh, token);
      var workshop = await workshopLoad.WaitAsync(token);
      token.ThrowIfCancellationRequested();
      if (workshop.PrunedImports is { } pruned &&
          pruned.Count != _settings.WallpaperEngineImports.Count)
      {
        var previous = _settings.WallpaperEngineImports;
        _settings.WallpaperEngineImports = new List<WallpaperEngineReference>(pruned);
        try
        {
          _settingsStore.Save(_settings);
        }
        catch
        {
          _settings.WallpaperEngineImports = previous;
          throw;
        }
      }
      var results = await Task.Run(
        () => WallpaperLibraryQuery.BuildResults(libraryItems, workshop.Items, search, token), token);
      token.ThrowIfCancellationRequested();
      _librarySummary.Text = results.TotalCount == 0
        ? Copy("暂无壁纸 · 点击左侧「添加壁纸」导入", "No wallpapers yet. Select Add wallpaper to import one.")
        : results.TotalCount > results.Items.Count
          ? Copy($"共 {results.TotalCount} 张，显示前 {results.Items.Count} 张", $"Showing {results.Items.Count} of {results.TotalCount} wallpapers")
          : Copy($"共 {results.TotalCount} 张壁纸", $"{results.TotalCount} available wallpapers");
      if (_displayedSearch != search || forceRefresh)
      {
        _libraryGrid.AutoScrollPosition = Point.Empty;
        _displayedSearch = search;
      }
      await UpdateLibraryCardsAsync(results.Items, token);
      token.ThrowIfCancellationRequested();
      if (forceRefresh || refreshImports)
      {
        _failedCardThumbnails.Clear();
      }
      ScheduleCardThumbnails();
    }
    catch (OperationCanceledException)
    {
      // A newer search or folder selection owns the next render.
    }
    catch (Exception exception)
    {
      _librarySummary.Text = Copy("读取壁纸库失败", "Could not load the wallpaper library");
      ShowError(exception);
    }
  }

  private async Task UpdateLibraryCardsAsync(
    IReadOnlyList<WallpaperItem> items,
    CancellationToken token)
  {
    var selectedPath = _selectedWallpaper?.Path;
    var existing = _libraryCards.ToDictionary(
      pair => pair.Key,
      pair => (WallpaperItem)pair.Value.Tag!,
      StringComparer.OrdinalIgnoreCase);
    var plan = WallpaperLibraryQuery.PlanCards(existing, items);

    _libraryGrid.SuspendLayout();
    try
    {
      token.ThrowIfCancellationRequested();
      foreach (var path in plan.RemovedPaths)
      {
        if (!_libraryCards.Remove(path, out var card))
        {
          continue;
        }
        if (ReferenceEquals(_selectedCard, card))
        {
          _selectedCard = null;
        }
        DisposeLibraryCard(card);
      }
      if (selectedPath is not null &&
          !items.Any(item => string.Equals(item.Path, selectedPath, StringComparison.OrdinalIgnoreCase)))
      {
        ClearLibrarySelection();
      }
      ApplyLibraryCardOrder(items);
      LayoutLibraryCards();
    }
    finally
    {
      _libraryGrid.ResumeLayout(true);
    }

    for (var offset = 0; offset < plan.AddedItems.Count; offset += WallpaperLibraryQuery.CardBatchSize)
    {
      token.ThrowIfCancellationRequested();
      var end = Math.Min(offset + WallpaperLibraryQuery.CardBatchSize, plan.AddedItems.Count);
      _libraryGrid.SuspendLayout();
      try
      {
        for (var index = offset; index < end; index++)
        {
          var item = plan.AddedItems[index];
          if (_libraryCards.ContainsKey(item.Path))
          {
            continue;
          }
          var card = CreateWallpaperCard(item);
          _libraryCards.Add(item.Path, card);
          _libraryGrid.Controls.Add(card);
        }
        ApplyLibraryCardOrder(items);
        LayoutLibraryCards();
      }
      finally
      {
        _libraryGrid.ResumeLayout(true);
      }
      if (end < plan.AddedItems.Count)
      {
        await Task.Yield();
      }
    }

    token.ThrowIfCancellationRequested();
    if (selectedPath is null || _selectedWallpaper?.Path != selectedPath)
    {
      return;
    }
    var selected = items.FirstOrDefault(
      item => string.Equals(item.Path, selectedPath, StringComparison.OrdinalIgnoreCase));
    if (selected is null || !_libraryCards.TryGetValue(selected.Path, out var selectedCard))
    {
      return;
    }
    if (!ReferenceEquals(_selectedCard, selectedCard))
    {
      SelectWallpaper(selected, selectedCard, showPreview: false);
    }
    else
    {
      _selectedWallpaper = selected;
    }
  }

  private bool CanLoadCardThumbnails =>
    !_startingInTray && !IsDisposed && !Disposing && Visible && _libraryGrid.Visible &&
    IsHandleCreated && WindowState != FormWindowState.Minimized &&
    _libraryGrid.ClientSize.Width > 0 && _libraryGrid.ClientSize.Height > 0;

  private void ScheduleCardThumbnails()
  {
    // Resize and visibility notifications can fire during the base constructor.
    if (_cardThumbnailTimer is null || _lifetime.IsCancellationRequested || IsDisposed || Disposing)
    {
      return;
    }
    if (CanLoadCardThumbnails)
    {
      _cardThumbnailTimer.Start();
    }
    else
    {
      _cardThumbnailTimer.Stop();
      _cardThumbnailCancellation?.Cancel();
    }
  }

  private PictureBox? FindNextCardThumbnail(int dpi)
  {
    var viewport = _libraryGrid.ClientRectangle;
    var prefetch = ManagerLayout.CardThumbnailWindow(viewport, dpi, 1);
    var retained = ManagerLayout.CardThumbnailWindow(viewport, dpi, 2);
    _cardThumbnailImages.RemoveWhere(image =>
    {
      if (retained.IntersectsWith(image.Parent!.Bounds))
      {
        return false;
      }
      ReleaseCardThumbnail(image);
      return true;
    });

    PictureBox? nearby = null;
    foreach (Control card in _libraryGrid.Controls)
    {
      if (!prefetch.IntersectsWith(card.Bounds) ||
          card.Controls[0] is not PictureBox { Image: null } image ||
          _failedCardThumbnails.Contains(image))
      {
        continue;
      }
      if (viewport.IntersectsWith(card.Bounds))
      {
        return image;
      }
      nearby ??= image;
    }
    return nearby;
  }

  private async Task LoadCardThumbnailsAsync()
  {
    // Keep one Shell request in flight across scrolls, searches and hide/show.
    while (_cardThumbnailLoad is null && CanLoadCardThumbnails)
    {
      var dpi = _libraryGrid.DeviceDpi;
      if (FindNextCardThumbnail(dpi) is not { Parent: { Tag: WallpaperItem item } card } image)
      {
        return;
      }
      using var cancellation = new CancellationTokenSource();
      _cardThumbnailCancellation = cancellation;
      var token = cancellation.Token;
      var scale = dpi / 96f;
      var load = Task.Run(
        () => ShellThumbnail.GetCardThumbnail(item, ScalePx(280, scale), ScalePx(170, scale), token),
        token);
      _cardThumbnailLoad = load;
      Image? thumbnail = null;
      try
      {
        thumbnail = await load;
      }
      catch (OperationCanceledException) when (token.IsCancellationRequested)
      {
        // The window was hidden or its DPI changed before decoding finished.
      }

      if (!ReferenceEquals(_cardThumbnailLoad, load))
      {
        // Dispose transferred ownership of the result to its continuation.
        return;
      }
      _cardThumbnailLoad = null;
      _cardThumbnailCancellation = null;
      if (token.IsCancellationRequested || !CanLoadCardThumbnails || dpi != _libraryGrid.DeviceDpi ||
          card.IsDisposed || card.Parent != _libraryGrid ||
          !ManagerLayout.CardThumbnailWindow(_libraryGrid.ClientRectangle, dpi, 1).IntersectsWith(card.Bounds))
      {
        thumbnail?.Dispose();
      }
      else if (thumbnail is null)
      {
        // Keep a failed attempt until refresh, replacement or a change of DPI.
        _failedCardThumbnails.Add(image);
      }
      else
      {
        image.Image = thumbnail;
        _cardThumbnailImages.Add(image);
      }
    }
  }

  private void ClearCardThumbnails()
  {
    foreach (var image in _cardThumbnailImages)
    {
      ReleaseCardThumbnail(image);
    }
    _cardThumbnailImages.Clear();
    _failedCardThumbnails.Clear();
  }

  private static void ReleaseCardThumbnail(PictureBox image)
  {
    if (image.Image is { } thumbnail)
    {
      image.Image = null;
      thumbnail.Dispose();
    }
  }

  private Panel CreateWallpaperCard(WallpaperItem item)
  {
    // Cards are created at runtime (after the form has scaled), so their pixel
    // constants must be scaled by the live DPI factor explicitly.
    var scale = DeviceDpi / 96f;
    var card = new Panel
    {
      Width = ScalePx(226, scale),
      BackColor = Surface,
      Cursor = Cursors.Hand,
      Tag = item,
      AccessibleName = $"{item.Name}，{item.SourceLabel}",
    };
    var image = new PictureBox
    {
      Dock = DockStyle.Top,
      Height = ScalePx(126, scale),
      BackColor = MediaBackdrop,
      SizeMode = PictureBoxSizeMode.Zoom,
      Cursor = Cursors.Hand,
    };
    card.Controls.Add(image);
    var title = CreateLabel(item.Name, 9.5f, FontStyle.Bold, TextPrimary);
    title.Location = new Point(ScalePx(10, scale), ScalePx(136, scale));
    title.Size = new Size(ScalePx(204, scale), ScalePx(22, scale));
    title.AutoEllipsis = true;
    title.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
    title.Cursor = Cursors.Hand;
    _toolTip.SetToolTip(title, item.Name);
    card.Controls.Add(title);
    var metaText = $"{item.SourceLabel} · {item.SizeLabel}";
    var meta = CreateLabel(metaText, 8.5f, FontStyle.Regular, TextMuted);
    meta.Location = new Point(ScalePx(10, scale), ScalePx(162, scale));
    meta.Size = new Size(ScalePx(204, scale), ScalePx(20, scale));
    meta.AutoEllipsis = true;
    meta.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
    meta.Cursor = Cursors.Hand;
    _toolTip.SetToolTip(meta, metaText);
    card.Controls.Add(meta);
    EnableDoubleBuffering(card);

    void SelectCard(object? _, EventArgs __) => SelectWallpaper(item, card);
    card.Click += SelectCard;
    image.Click += SelectCard;
    title.Click += SelectCard;
    meta.Click += SelectCard;
    foreach (Control control in new Control[] { card, image, title, meta })
    {
      control.MouseEnter += (_, _) =>
      {
        if (card != _selectedCard)
        {
          card.BackColor = SurfaceHover;
        }
      };
      control.MouseLeave += (_, _) =>
      {
        if (card != _selectedCard)
        {
          card.BackColor = Surface;
        }
      };
    }
    return card;
  }

  private void SelectWallpaper(WallpaperItem item, Control card, bool showPreview = true)
  {
    if (_busy || (ReferenceEquals(_selectedCard, card) && _framingReady))
    {
      return;
    }
    if (_selectedCard is not null && !_selectedCard.IsDisposed)
    {
      _selectedCard.BackColor = Surface;
    }
    CancelSelectionPreview();
    SetCropEditing(false);
    _framingReady = false;
    _savedFraming = WallpaperFraming.Default;
    _draftFraming = _savedFraming;
    _selectedWallpaper = item;
    _selectedCard = card;
    card.BackColor = SelectedSurface;
    _selectionTitle.Text = item.Name;
    _selectionMeta.Text = $"{item.SourceLabel} · {item.Extension} · {item.SizeLabel}";
    _toolTip.SetToolTip(_selectionTitle, item.Name);
    _toolTip.SetToolTip(_selectionMeta, _selectionMeta.Text);
    if (showPreview && _previewTab.Visible)
    {
      _previewTab.PerformClick();
    }
    UpdatePreviewTarget();
    UpdateCropTools();
    _selectionLoad = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token);
    var token = _selectionLoad.Token;
    _ = LoadWallpaperFramingAsync(item, token);
    _ = ShowPreviewAsync(item, token);
  }

  private async Task LoadWallpaperFramingAsync(WallpaperItem item, CancellationToken token)
  {
    try
    {
      var framing = await _service.GetWallpaperFramingAsync(item.Path, token);
      token.ThrowIfCancellationRequested();
      _savedFraming = framing;
      _draftFraming = framing;
      _framingReady = true;
      UpdateCropTools();
    }
    catch (Exception) when (token.IsCancellationRequested)
    {
      // A new selection or shutdown owns the preview.
    }
    catch (Exception)
    {
      ShowMessage(Copy("无法读取已保存的画面设置。", "Could not load saved framing."), true);
    }
  }

  private async Task ShowPreviewAsync(WallpaperItem item, CancellationToken token)
  {
    try
    {
      switch (item.Kind)
      {
        case WallpaperKind.Video:
          _preview.ShowVideo(item.Path);
          break;
        case WallpaperKind.Scene:
          _ = LoadSceneCoverAsync(item, token);
          await LoadScenePreviewAsync(item);
          break;
        default:
          _preview.ShowStatus(Copy("正在加载图片…", "Loading image…"));
          var image = await Task.Run(() => WallpaperPreview.DecodeImage(item.Path), token);
          token.ThrowIfCancellationRequested();
          _preview.ShowImage(image);
          break;
      }
    }
    catch (Exception) when (token.IsCancellationRequested)
    {
      // A new selection or shutdown owns the preview.
    }
    catch (Exception)
    {
      _preview.ShowStatus(Copy("无法打开此壁纸的原始画面", "Could not open the original wallpaper"));
    }
  }

  private async Task BeginCropAsync()
  {
    if (_selectedWallpaper is not { } item || !_framingReady || _editingCrop || _busy)
    {
      return;
    }
    _draftFraming = _savedFraming;
    _cropResetRequested = false;
    SetCropEditing(true);
    UpdatePreviewTarget();
    UpdateCropTools();
    if (item.Kind == WallpaperKind.Scene && !_preview.HasMedia)
    {
      UpdateScenePlaceholder();
      await LoadScenePreviewAsync(item);
    }
  }

  private async Task LoadScenePreviewAsync(WallpaperItem item)
  {
    if (_scenePreviewLoad is not null || _selectionLoad is null)
    {
      return;
    }
    var load = CancellationTokenSource.CreateLinkedTokenSource(_selectionLoad.Token);
    _scenePreviewLoad = load;
    var token = load.Token;
    _scenePreviewStatus = Copy("正在渲染场景画面…", "Rendering scene preview…");
    UpdateScenePlaceholder();
    try
    {
      using var frame = await _service.CaptureScenePreviewAsync(item.Path, token);
      var image = await Task.Run(() => WallpaperPreview.DecodeSceneFrame(frame), token);
      token.ThrowIfCancellationRequested();
      _preview.ShowImage(image);
    }
    catch (Exception) when (token.IsCancellationRequested)
    {
      // Cancellation or a new selection owns the preview.
    }
    catch (Exception exception)
    {
      _scenePreviewStatus = Copy("场景画面预览不可用", "Scene preview unavailable");
      UpdateScenePlaceholder();
      if (_editingCrop)
      {
        ShowMessage(exception.Message, true);
      }
    }
    finally
    {
      if (ReferenceEquals(_scenePreviewLoad, load))
      {
        _scenePreviewLoad = null;
      }
      load.Dispose();
    }
  }

  private async Task LoadSceneCoverAsync(WallpaperItem item, CancellationToken token)
  {
    try
    {
      var path = WallpaperEngineReferenceCatalog.GetPreviewPath(item);
      if (string.Equals(path, item.Path, StringComparison.OrdinalIgnoreCase))
      {
        return;
      }
      var cover = await Task.Run(() => WallpaperPreview.DecodeImage(path), token);
      token.ThrowIfCancellationRequested();
      _sceneCover = cover;
      UpdateScenePlaceholder();
    }
    catch (Exception)
    {
      // The cover is optional. The scene preview uses the renderer's frame.
    }
  }

  private void UpdateScenePlaceholder()
  {
    if (_preview.HasMedia && _scenePreviewLoad is null)
    {
      return;
    }
    var cover = _editingCrop ? null : _sceneCover;
    _preview.ShowStatus(cover is null ? _scenePreviewStatus : Copy($"工坊封面\n{_scenePreviewStatus}", $"Workshop cover\n{_scenePreviewStatus}"), cover);
  }

  private void EndCrop()
  {
    SetCropEditing(false);
    _cropResetRequested = false;
    _draftFraming = _savedFraming;
    if (_selectedWallpaper?.Kind == WallpaperKind.Scene && !_preview.HasMedia)
    {
      UpdateScenePlaceholder();
    }
    UpdateCropTools();
  }

  private void CancelSelectionPreview()
  {
    _scenePreviewLoad?.Cancel();
    _scenePreviewLoad = null;
    _sceneCover = null;
    _scenePreviewStatus = string.Empty;
    _selectionLoad?.Cancel();
    _selectionLoad?.Dispose();
    _selectionLoad = null;
  }

  private void SetCropEditing(bool editing)
  {
    if (_editingCrop != editing)
    {
      _editingCrop = editing;
      _previewHeading.Text = editing ? Copy("调整画面", "Adjust framing") : Copy("预览与应用", "Preview and apply");
      _resizePanes?.Invoke();
      ResizePreview();
      if (_previewSlot.Parent is ScrollableControl body)
      {
        body.AutoScrollPosition = Point.Empty;
      }
    }
  }

  private void UpdateCropTools()
  {
    _updatingCropTools = true;
    try
    {
      var contain = _draftFraming.Mode == "contain";
      var canAdjust = _editingCrop && !_busy && _preview.HasMedia;
      _designButton.Visible = !_editingCrop;
      _designButton.Enabled = !_busy && _framingReady &&
        (_preview.HasMedia || _selectedWallpaper?.Kind == WallpaperKind.Scene);
      _designTools.Visible = _editingCrop;
      _cropMode.SelectedIndex = contain ? 1 : 0;
      _cropMode.Enabled = canAdjust;
      _cropZoom.Value = contain ? 100 : (int)Math.Round(_draftFraming.Zoom * 100);
      _cropZoom.Enabled = canAdjust && !contain;
      _resetCrop.Enabled = canAdjust;
      _cancelCrop.Enabled = !_busy;
      _languageButton.Enabled = _languageReady && !_busy && !_editingCrop;
      _applyButton.Enabled = !_busy && _selectedWallpaper is not null && (!_editingCrop || canAdjust);
      foreach (var control in _appearanceControls)
      {
        control.Visible = !_editingCrop;
      }
      UpdateCropHint();
      _preview.SetFraming(_draftFraming, canAdjust);
    }
    finally
    {
      _updatingCropTools = false;
    }
  }

  private void UpdateCropHint()
  {
    if (_editingCrop)
    {
      var target = _usesScreenRatio ? Copy("屏幕工作区比例", "Screen work area") : Copy("Codex 窗口比例", "Codex window");
      _cropHint.Text = _draftFraming.Mode == "contain"
        ? Copy($"{target} · 完整显示", $"{target} · Fit entire wallpaper")
        : Copy($"{target} · 缩放 {_cropZoom.Value}%\n可拖动画面调整位置", $"{target} · Zoom {_cropZoom.Value}%\nDrag to reposition");
    }
  }

  private async Task ApplySelectedAsync()
  {
    if (_selectedWallpaper is null)
    {
      return;
    }
    var item = _selectedWallpaper;
    var applyFraming = _editingCrop;
    var changedFraming = applyFraming && (_cropResetRequested || _draftFraming != _savedFraming);
    var framing = _draftFraming;
    var applied = false;
    string? previewFallbackMessage = null;
    await RunOperationAsync(
      Copy($"正在应用 {item.Name}…", $"Applying {item.Name}…"),
      async () =>
      {
        try
        {
          if (item.Source == WallpaperSource.WallpaperEngine)
          {
            if (changedFraming)
            {
              await _service.ApplyWallpaperEngineAsync(item.Path, framing, _lifetime.Token);
            }
            else
            {
              await _service.ApplyWallpaperEngineAsync(item.Path, _lifetime.Token);
            }
          }
          else
          {
            if (changedFraming)
            {
              await _service.ApplyWallpaperAsync(item.Path, framing, _lifetime.Token);
            }
            else
            {
              await _service.ApplyWallpaperAsync(item.Path, _lifetime.Token);
            }
          }
        }
        catch (Exception exception) when (
          !applyFraming && item.Source == WallpaperSource.WallpaperEngine &&
          item.Kind == WallpaperKind.Scene &&
          exception is not OperationCanceledException)
        {
          await _service.ApplyWallpaperEngineSceneFallbackAsync(item.Path, exception, _lifetime.Token);
          previewFallbackMessage = Copy($"{exception.Message} 已回退应用该场景的静态预览图。", $"{exception.Message} The scene's still preview was applied instead.");
        }
        applied = true;
      },
      Copy($"已应用：{item.Name}", $"Applied: {item.Name}"));
    if (previewFallbackMessage is not null)
    {
      MessageBox.Show(
        this,
        previewFallbackMessage,
        DisplayName,
        MessageBoxButtons.OK,
        MessageBoxIcon.Warning);
    }
    if (applied && applyFraming && ReferenceEquals(_selectedWallpaper, item))
    {
      _savedFraming = framing;
      EndCrop();
    }
  }

  private async Task CommitRevealAsync()
  {
    var value = _revealSlider.Value;
    await RunOperationAsync(
      Copy($"正在设置主题透明度 {value}%…", $"Setting wallpaper visibility to {value}%…"),
      () => _service.SetRevealAsync(value, _lifetime.Token),
      value switch
      {
        0 => Copy("主题已完全不透明。", "The wallpaper is hidden."),
        100 => Copy("主题已完全透明，正在显示原始壁纸画面。", "The full wallpaper is visible."),
        _ => Copy($"主题透明度已设为 {value}%。", $"Wallpaper visibility set to {value}%.")
      },
      refreshLibrary: false);
  }

  private async Task CommitPanelTransparencyAsync()
  {
    var value = _panelSlider.Value;
    await RunOperationAsync(
      Copy($"正在设置面板透明度 {value}%…", $"Setting panel transparency to {value}%…"),
      () => _service.SetPanelTransparencyAsync(value, _lifetime.Token),
      value switch
      {
        0 => Copy("面板已调成最实（磨玻璃最浓）。", "Panels are at their most opaque."),
        100 => Copy("面板已调成最透（磨玻璃最淡）。", "Panels are at their most transparent."),
        _ => Copy($"面板透明度已设为 {value}%。", $"Panel transparency set to {value}%.")
      },
      refreshLibrary: false);
  }

  private async Task CommitPerformanceModeAsync(PerformanceMode mode)
  {
    if (_busy || _sceneExit.IsExitInProgress || _service.PerformanceMode == mode)
    {
      UpdatePerformanceModeControls(_service.PerformanceMode);
      return;
    }
    var hadChoiceFocus = _performanceSmooth.Focused || _performanceBalanced.Focused || _performanceSaver.Focused;
    var option = PerformanceModePolicy.OptionFor(mode);
    await RunOperationAsync(
      Copy("正在切换性能档位…", "Switching performance mode…"),
      () => _service.SetPerformanceModeAsync(mode, _lifetime.Token),
      Copy($"性能档位已设为{option.ChineseLabel}。", $"Performance mode set to {option.EnglishLabel}."),
      refreshLibrary: false);
    if (!IsDisposed && !_busy && hadChoiceFocus && ContainsFocus)
    {
      var selected = PerformanceChoice(_service.PerformanceMode);
      if (selected.CanFocus) selected.Focus();
    }
  }

  private async Task RestoreAsync()
  {
    var answer = MessageBox.Show(
      Copy("这会停止动态壁纸并恢复 Codex 官方外观。Codex 可能需要重启一次。是否继续？", "This will stop the wallpaper and restore the original Codex appearance. Codex may need to restart. Continue?"),
      Copy("恢复官方外观", "Restore Codex appearance"),
      MessageBoxButtons.YesNo,
      MessageBoxIcon.Warning,
      MessageBoxDefaultButton.Button2);
    if (answer != DialogResult.Yes)
    {
      return;
    }

    await RunOperationAsync(
      Copy("正在恢复 Codex 官方外观…", "Restoring the original Codex appearance…"),
      () => _service.RestoreAsync(_lifetime.Token),
      Copy("已恢复 Codex 官方外观。", "The original Codex appearance was restored."),
      refreshLibrary: false);
  }

  private void ShowSavedThemes()
  {
    using var dialog = new SavedThemesDialog(_service, _lifetime.Token) { Icon = _appIcon };
    dialog.ShowDialog(this);
    if (dialog.LastAppliedTheme is not null)
    {
      ShowMessage(Copy($"已应用：{dialog.LastAppliedTheme.Name}", $"Applied: {dialog.LastAppliedTheme.Name}"), false);
      RefreshStatus();
    }
  }

  private async Task ShowWallpaperEngineAsync()
  {
    using var dialog = new WallpaperEngineDialog(_service, _lifetime.Token) { Icon = _appIcon };
    if (dialog.ShowDialog(this) == DialogResult.OK && dialog.ImportedItems.Count > 0)
    {
      var added = WallpaperEngineReferenceCatalog.AddImports(
        _settings.WallpaperEngineImports,
        dialog.ImportedItems);
      if (added > 0)
      {
        _settingsStore.Save(_settings);
      }
      await ReloadLibraryAsync(refreshImports: true);
      ShowMessage(
        added == 0 ? Copy("所选 Wallpaper Engine 视频已在主页中。", "The selected Workshop wallpapers are already in your library.") : Copy($"已导入主页：{added} 个 Wallpaper Engine 视频。", $"Added {added} Workshop wallpapers to your library."),
        false);
    }
  }

  private async Task ImportWallpapersAsync()
  {
    using var dialog = new OpenFileDialog
    {
      Title = Copy("添加壁纸", "Add wallpaper"),
      Filter = Copy("支持的壁纸|*.png;*.jpg;*.jpeg;*.webp;*.mp4;*.webm|图片壁纸|*.png;*.jpg;*.jpeg;*.webp|动态壁纸|*.mp4;*.webm",
        "Wallpaper files|*.png;*.jpg;*.jpeg;*.webp;*.mp4;*.webm|Images|*.png;*.jpg;*.jpeg;*.webp|Videos|*.mp4;*.webm"),
      InitialDirectory = _settings.LibraryPath,
      Multiselect = true,
      CheckFileExists = true,
      RestoreDirectory = true,
    };
    if (dialog.ShowDialog(this) != DialogResult.OK)
    {
      return;
    }

    SetBusy(true);
    ShowMessage(Copy($"正在添加 {dialog.FileNames.Length} 个壁纸…", $"Adding {dialog.FileNames.Length} wallpapers…"), false);
    try
    {
      Directory.CreateDirectory(_settings.LibraryPath);
      var added = 0;
      foreach (var source in dialog.FileNames)
      {
        _lifetime.Token.ThrowIfCancellationRequested();
        var sourcePath = Path.GetFullPath(source);
        if (!WallpaperCatalog.IsSupported(sourcePath))
        {
          throw new InvalidOperationException(
            Copy($"不支持的壁纸格式：{Path.GetFileName(sourcePath)}", $"Unsupported wallpaper format: {Path.GetFileName(sourcePath)}"));
        }
        if ((File.GetAttributes(sourcePath) & FileAttributes.ReparsePoint) != 0)
        {
          throw new InvalidOperationException(
            Copy($"壁纸不能是符号链接或重解析点：{Path.GetFileName(sourcePath)}", $"Wallpapers must be regular files: {Path.GetFileName(sourcePath)}"));
        }
        if (IsInsideDirectory(sourcePath, _settings.LibraryPath))
        {
          continue;
        }

        var destination = GetAvailableDestination(
          _settings.LibraryPath,
          Path.GetFileName(sourcePath));
        await using var input = new FileStream(
          sourcePath,
          FileMode.Open,
          FileAccess.Read,
          FileShare.Read,
          1024 * 1024,
          FileOptions.Asynchronous | FileOptions.SequentialScan);
        await using var output = new FileStream(
          destination,
          FileMode.CreateNew,
          FileAccess.Write,
          FileShare.None,
          1024 * 1024,
          FileOptions.Asynchronous | FileOptions.SequentialScan);
        await input.CopyToAsync(output, _lifetime.Token);
        await output.FlushAsync(_lifetime.Token);
        added++;
      }

      _catalog.InvalidateIndex();
      await ReloadLibraryAsync(forceRefresh: true);
      ShowMessage(
        added == 0 ? Copy("所选壁纸已在当前壁纸库中。", "The selected wallpapers are already in this library.") : Copy($"已添加 {added} 个壁纸。", $"Added {added} wallpapers."),
        false);
    }
    catch (OperationCanceledException) when (_lifetime.IsCancellationRequested)
    {
      // App shutdown owns cancellation.
    }
    catch (Exception exception)
    {
      _catalog.InvalidateIndex();
      await ReloadLibraryAsync(forceRefresh: true);
      ShowError(exception);
    }
    finally
    {
      SetBusy(false);
    }
  }

  private async Task ChooseLibraryAsync()
  {
    using var dialog = new FolderBrowserDialog
    {
      Description = Copy("选择 Codex 壁纸库文件夹", "Choose the Codex wallpaper library folder"),
      SelectedPath = _settings.LibraryPath,
      ShowNewFolderButton = true,
      UseDescriptionForTitle = true,
    };
    if (dialog.ShowDialog(this) != DialogResult.OK)
    {
      return;
    }
    _settings.LibraryPath = Path.GetFullPath(dialog.SelectedPath);
    _settingsStore.Save(_settings);
    _libraryPathLabel.Text = CompactPath(_settings.LibraryPath);
    _toolTip.SetToolTip(_libraryPathLabel, _settings.LibraryPath);
    _catalog.InvalidateIndex();
    await ReloadLibraryAsync(forceRefresh: true);
  }

  private void OpenLibraryFolder()
  {
    Directory.CreateDirectory(_settings.LibraryPath);
    Process.Start(new ProcessStartInfo
    {
      FileName = "explorer.exe",
      UseShellExecute = true,
      ArgumentList = { _settings.LibraryPath },
    });
  }

  private async Task RunOperationAsync(
    string progress,
    Func<Task> operation,
    string success,
    bool refreshLibrary = false)
  {
    if (_busy || _sceneExit.IsExitInProgress)
    {
      return;
    }
    SetBusy(true);
    ShowMessage(progress, false);
    try
    {
      await operation();
      ShowMessage(success, false);
      RefreshStatus();
      if (refreshLibrary)
      {
        _catalog.InvalidateIndex();
        await ReloadLibraryAsync(forceRefresh: true);
      }
    }
    catch (OperationCanceledException) when (_lifetime.IsCancellationRequested)
    {
      // App shutdown owns cancellation.
    }
    catch (OperationCanceledException exception)
    {
      ShowMessage(exception.Message, false);
    }
    catch (Exception exception)
    {
      ShowError(exception);
    }
    finally
    {
      SetBusy(false);
    }
  }

  private bool ConfirmCodexRestart(string message) =>
    MessageBox.Show(
      this,
      message,
      DisplayName,
      MessageBoxButtons.YesNo,
      MessageBoxIcon.Warning,
      MessageBoxDefaultButton.Button2) == DialogResult.Yes;

  private void RefreshStatus()
  {
    var status = _service.GetStatus();
    _pauseRequested = status.Paused;
    _statusLabel.Text = Copy($"{status.Summary}\r\n当前壁纸：{status.CurrentWallpaperLabel}", $"{status.Summary}\r\nCurrent wallpaper: {status.CurrentWallpaperLabel}");
    _toolTip.SetToolTip(_statusLabel, Copy($"{status.Summary}；当前壁纸：{status.CurrentWallpaperLabel}", $"{status.Summary} · Current wallpaper: {status.CurrentWallpaperLabel}"));
    _statusDot.BackColor = status.Paused
      ? Warning
      : status.WatcherRunning
        ? Success
        : status.CodexRunning
          ? Accent
          : Warning;
    _pauseButton.Text = status.Paused ? Copy("恢复皮肤", "Resume skin") : Copy("暂停皮肤", "Pause skin");
    _pauseButton.Glyph = status.Paused ? ActionGlyph.Play : ActionGlyph.Pause;
    _pauseButton.Enabled = !_busy && (status.WatcherRunning || status.Paused);
    if (!_revealSlider.Focused)
    {
      _revealSlider.Value = Math.Clamp(status.RevealPercent, 0, 100);
      UpdateRevealLabel();
    }
    if (!_panelSlider.Focused)
    {
      // A theme with no stored preference must not have its slider snapped back
      // to the default. status.PanelTransparencyPercent is null both before the
      // user touches the slider and right after a theme switch, so the old
      // "?? 30" reset undid every drag: the value returned to 30, which renders
      // at exactly the same alpha as the unset fallback, so the slider looked
      // dead. Only mirror a real stored value and otherwise leave the knob be.
      if (status.PanelTransparencyPercent is int storedPanelPercent)
      {
        _panelSlider.Value = Math.Clamp(storedPanelPercent, 0, 100);
      }
      UpdatePanelLabel(status.PanelTransparencyPercent is null);
    }
    UpdatePerformanceModeControls(status.PerformanceMode);
    UpdatePlaybackStatus(status);
    _trayIcon.Text = $"{DisplayName} · {status.Summary}";
  }

  private void UpdatePlaybackStatus(DreamSkinStatus status)
  {
    _playbackStatusLabel.Text = status.PlaybackSummary;
    var description = status.PlaybackSummary.Replace("\r\n", " · ", StringComparison.Ordinal);
    _playbackStatusLabel.AccessibleDescription = description;
    _toolTip.SetToolTip(_playbackStatusLabel, description);
  }

  private void UpdatePerformanceModeControls(PerformanceMode mode)
  {
    var selected = PerformanceModePolicy.OptionFor(mode);
    _performanceLabel.Text = Copy(selected.ChineseDescription, selected.EnglishDescription);
    _toolTip.SetToolTip(_performanceLabel, _performanceLabel.Text);
    foreach (var (choice, option) in new[]
    {
      (_performanceSmooth, PerformanceModePolicy.OptionFor(PerformanceMode.Smooth)),
      (_performanceBalanced, PerformanceModePolicy.OptionFor(PerformanceMode.Balanced)),
      (_performanceSaver, PerformanceModePolicy.OptionFor(PerformanceMode.Saver)),
    })
    {
      var isSelected = option.Mode == mode;
      choice.Checked = isSelected;
      choice.TabStop = isSelected;
      choice.AccessibleDescription = Copy(
        $"{option.ChineseDescription} {(isSelected ? "已选择" : "未选择")}",
        $"{option.EnglishDescription} {(isSelected ? "Selected" : "Not selected")}");
      _toolTip.SetToolTip(choice, choice.AccessibleDescription);
    }
  }

  private ChoiceButton PerformanceChoice(PerformanceMode mode) => mode switch
  {
    PerformanceMode.Smooth => _performanceSmooth,
    PerformanceMode.Balanced => _performanceBalanced,
    PerformanceMode.Saver => _performanceSaver,
    _ => throw new ArgumentOutOfRangeException(nameof(mode)),
  };

  private void HandlePerformanceChoiceKeyDown(PerformanceMode mode, KeyEventArgs args)
  {
    if (args.Modifiers != Keys.None) return;
    if (args.KeyCode == Keys.Enter)
    {
      args.Handled = true;
      args.SuppressKeyPress = true;
      if (!_busy && !_sceneExit.IsExitInProgress)
      {
        _ = CommitPerformanceModeAsync(mode);
      }
      return;
    }
    if (args.KeyCode is not (Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.Home or Keys.End))
    {
      return;
    }
    args.Handled = true;
    args.SuppressKeyPress = true;
    if (_busy || _sceneExit.IsExitInProgress)
    {
      return;
    }
    var modes = new[] { PerformanceMode.Smooth, PerformanceMode.Balanced, PerformanceMode.Saver };
    var current = Array.IndexOf(modes, mode);
    var next = args.KeyCode switch
    {
      Keys.Home => modes[0],
      Keys.End => modes[^1],
      Keys.Left or Keys.Up => modes[(current + modes.Length - 1) % modes.Length],
      _ => modes[(current + 1) % modes.Length],
    };
    PerformanceChoice(next).Focus();
    if (_service.PerformanceMode != next)
    {
      _ = CommitPerformanceModeAsync(next);
    }
  }

  private void UpdateRevealLabel()
  {
    _revealLabel.Text = _revealSlider.Value switch
    {
      0 => Copy("0% · 完全不透明", "0% · Wallpaper hidden"),
      100 => Copy("100% · 完全透明（原始壁纸）", "100% · Full wallpaper"),
      var value => Copy($"{value}% · 壁纸逐步透出", $"{value}% · Wallpaper visibility")
    };
    _toolTip.SetToolTip(_revealLabel, _revealLabel.Text);
  }

  private void UpdatePanelLabel(bool usingDefault = false)
  {
    _panelLabel.Text = usingDefault ? Copy("未自定义 · 默认磨玻璃", "Default frosted panels") : _panelSlider.Value switch
    {
      0 => Copy("0% · 面板最实（磨玻璃最浓）", "0% · Most opaque"),
      100 => Copy("100% · 面板最透（磨玻璃最淡）", "100% · Most transparent"),
      var value => Copy($"{value}% · 界面磨玻璃浓度", $"{value}% · Panel transparency")
    };
    _toolTip.SetToolTip(_panelLabel, _panelLabel.Text);
  }

  private void SetBusy(bool busy)
  {
    _busy = busy;
    _startButton.Enabled = !busy;
    _importButton.Enabled = !busy;
    _restoreButton.Enabled = !busy;
    _themesButton.Enabled = !busy;
    _wallpaperEngineButton.Enabled = !busy;
    UpdateCropTools();
    _revealSlider.Enabled = !busy;
    _panelSlider.Enabled = !busy;
    _performanceSmooth.Enabled = !busy;
    _performanceBalanced.Enabled = !busy;
    _performanceSaver.Enabled = !busy;
    UpdatePerformanceModeControls(_service.PerformanceMode);
    _searchBox.Enabled = !busy;
    UseWaitCursor = busy;
  }

  private void ShowLanguageMenu()
  {
    if (_busy || _editingCrop)
    {
      return;
    }

    // Build once for this window. A successful switch constructs a new window.
    if (_languageMenu.Items.Count == 0)
    {
      AddLanguage("System / 系统", LanguagePreference.System);
      AddLanguage("English", LanguagePreference.English);
      AddLanguage("简体中文", LanguagePreference.Chinese);
    }
    _languageMenu.Show(_languageButton, new Point(0, _languageButton.Height));

    void AddLanguage(string label, LanguagePreference preference)
    {
      var item = new ToolStripMenuItem(label) { Checked = ManagerLanguage.Selection == preference };
      item.Click += (_, _) => ChangeLanguage(preference);
      _languageMenu.Items.Add(item);
    }
  }

  private void ChangeLanguage(LanguagePreference preference)
  {
    if (ManagerLanguage.Selection == preference || _busy || _editingCrop)
    {
      return;
    }
    try
    {
      ManagerLanguage.SavePreference(Path.GetDirectoryName(_settingsStore.SettingsPath)!, preference);
    }
    catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
    {
      ShowError(exception);
      return;
    }
    RequestedLanguage = preference;
    _allowExit = true;
    Close();
  }

  private void ShowMessage(string message, bool error)
  {
    _messageLabel.Text = message;
    _messageLabel.ForeColor = error ? ErrorText : TextMuted;
    _toolTip.SetToolTip(_messageLabel, message);
  }

  private void ShowError(Exception exception)
  {
    ShowMessage(exception.Message, true);
    MessageBox.Show(
      exception.Message,
      DisplayName,
      MessageBoxButtons.OK,
      MessageBoxIcon.Error);
  }

  private NotifyIcon BuildTrayIcon()
  {
    var menu = new ContextMenuStrip
    {
      BackColor = SurfaceRaised,
      ForeColor = TextPrimary,
      Renderer = new ToolStripProfessionalRenderer(new DarkColorTable()),
    };
    void AddItem(string label, ActionGlyph glyph, EventHandler onClick)
    {
      var image = ActionButton.DrawGlyph(glyph, TextPrimary, DeviceDpi);
      var item = menu.Items.Add(label, image, onClick);
      item.Disposed += (_, _) => image.Dispose();
    }

    AddItem(Copy("打开壁纸管理器", "Open wallpaper manager"), ActionGlyph.Window, (_, _) => ShowManager());
    AddItem(Copy("启动 / 重新应用", "Start / Reapply"), ActionGlyph.Play, async (_, _) => await RunOperationAsync(
      Copy("正在启动 Codex 动态壁纸…", "Starting Codex Dynamic Skin…"),
      () => _service.StartAsync(_lifetime.Token),
      Copy("Codex 动态壁纸已启动。", "Codex Dynamic Skin has started.")));
    AddItem(Copy("暂停 / 恢复", "Pause / Resume"), ActionGlyph.Pause, async (_, _) =>
    {
      var status = _service.GetStatus();
      await RunOperationAsync(
        status.Paused ? Copy("正在恢复皮肤…", "Resuming skin…") : Copy("正在暂停皮肤…", "Pausing skin…"),
        () => _service.SetPausedAsync(!status.Paused, _lifetime.Token),
        status.Paused ? Copy("皮肤已恢复。", "Skin resumed.") : Copy("皮肤已暂停。", "Skin paused."));
    });
    menu.Items.Add(new ToolStripSeparator());
    AddItem(Copy("退出管理器", "Exit manager"), ActionGlyph.Close, async (_, _) => await _sceneExit.RequestExitAsync());
    var tray = new NotifyIcon
    {
      Icon = _trayGlyph,
      Text = DisplayName,
      Visible = true,
      ContextMenuStrip = menu,
    };
    tray.DoubleClick += (_, _) => ShowManager();
    return tray;
  }

  private SceneExitChoice PromptSceneExitChoice()
  {
    var answer = MessageBox.Show(
      this,
      SceneExitPolicy.ExitPromptMessage,
      SceneExitPolicy.ExitPromptTitle,
      MessageBoxButtons.YesNo,
      MessageBoxIcon.Warning,
      MessageBoxDefaultButton.Button1);
    return SceneExitPolicy.FromDialogResult(answer);
  }

  private async Task StopActiveSceneForExitAsync(CancellationToken cancellationToken)
  {
    SetBusy(true);
    ShowMessage(SceneExitPolicy.ExitingMessage, false);
    try
    {
      await _service.StopActiveSceneForExitAsync(cancellationToken);
    }
    finally
    {
      if (!IsDisposed)
      {
        SetBusy(false);
      }
    }
  }

  private void HideManagerForSceneExit()
  {
    var wasVisible = Visible;
    _preview.PauseVideo();
    Hide();
    if (wasVisible)
    {
      _trayIcon.ShowBalloonTip(
        1800,
        DisplayName,
        SceneExitPolicy.HiddenWithSceneNotification,
        ToolTipIcon.Info);
    }
  }

  private void ShowManager()
  {
    Show();
    WindowState = FormWindowState.Normal;
    Activate();
    BringToFront();
    _preview.ResumeVideo();
    UpdateStatusRefreshMode();
  }

  private void UpdateStatusRefreshMode()
  {
    if (IsDisposed || Disposing || _statusTimer?.Enabled != true)
    {
      return;
    }
    var minimized = WindowState == FormWindowState.Minimized;
    var background = StatusRefreshPolicy.IsBackground(Visible, minimized);
    var interval = StatusRefreshPolicy.IntervalMilliseconds(Visible, minimized);
    if (_statusTimer.Interval != interval)
    {
      _statusTimer.Interval = interval;
    }
    var refreshImmediately = StatusRefreshPolicy.ShouldRefreshImmediately(_statusRefreshBackground, background);
    _statusRefreshBackground = background;
    if (refreshImmediately)
    {
      RefreshStatus();
    }
  }

  private void OnFormClosing(object? sender, FormClosingEventArgs args)
  {
    if (_allowExit || args.CloseReason == CloseReason.WindowsShutDown)
    {
      return;
    }
    args.Cancel = true;
    _preview.PauseVideo();
    Hide();
    _trayIcon.ShowBalloonTip(
      1800,
      DisplayName,
      Copy("管理器仍在任务栏托盘运行。", "The manager is still running in the system tray."),
      ToolTipIcon.Info);
  }

  private void ClearLibrarySelection()
  {
    CancelSelectionPreview();
    SetCropEditing(false);
    _framingReady = false;
    _savedFraming = WallpaperFraming.Default;
    _draftFraming = _savedFraming;
    if (_selectedCard is { IsDisposed: false } selectedCard)
    {
      selectedCard.BackColor = Surface;
    }
    _selectedWallpaper = null;
    _selectedCard = null;
    _selectionTitle.Text = Copy("请选择一张壁纸", "Select a wallpaper");
    _selectionMeta.Text = Copy("支持 PNG、JPEG、WebP、MP4、WebM", "PNG, JPEG, WebP, MP4, WebM");
    _toolTip.SetToolTip(_selectionTitle, null);
    _toolTip.SetToolTip(_selectionMeta, null);
    _preview.ShowStatus(Copy("请选择壁纸", "Select a wallpaper"));
    UpdateCropTools();
  }

  private void DisposeLibraryCard(Panel card)
  {
    var image = (PictureBox)card.Controls[0];
    _cardThumbnailImages.Remove(image);
    _failedCardThumbnails.Remove(image);
    ReleaseCardThumbnail(image);
    card.Dispose();
  }

  private void ApplyLibraryCardOrder(IReadOnlyList<WallpaperItem> items)
  {
    var position = 0;
    foreach (var item in items)
    {
      if (!_libraryCards.TryGetValue(item.Path, out var card) ||
          !_libraryGrid.Controls.Contains(card))
      {
        continue;
      }
      if (_libraryGrid.Controls.GetChildIndex(card) != position)
      {
        _libraryGrid.Controls.SetChildIndex(card, position);
      }
      position++;
    }
  }

  private void LayoutLibraryCards()
  {
    var dpi = _libraryGrid.DeviceDpi;
    var scrollbarWidth = SystemInformation.VerticalScrollBarWidth;
    if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 14393))
    {
      scrollbarWidth = Math.Max(scrollbarWidth, GetSystemMetricsForDpi(2, (uint)dpi)); // SM_CXVSCROLL
    }
    var layout = ManagerLayout.ArrangeWallpapers(
      _libraryGrid.Width, _libraryGrid.Height, _libraryGrid.Controls.Count, dpi, scrollbarWidth);
    var scrollOffset = _libraryGrid.AutoScrollPosition;
    _libraryGrid.SuspendLayout();
    try
    {
      for (var index = 0; index < _libraryGrid.Controls.Count; index++)
      {
        var bounds = layout.CardBounds(index);
        bounds.Offset(scrollOffset);
        _libraryGrid.Controls[index].Bounds = bounds;
      }
      _libraryGrid.AutoScrollMinSize = new Size(0, layout.ContentHeight);
    }
    finally
    {
      _libraryGrid.ResumeLayout(true);
    }
    ScheduleCardThumbnails();
  }

  private static int ScalePx(int value, float scale) => (int)MathF.Round(value * scale);

  private static void EnableDoubleBuffering(Control control)
  {
    typeof(Control)
      .GetProperty("DoubleBuffered", BindingFlags.Instance | BindingFlags.NonPublic)
      ?.SetValue(control, true);
  }

  private static Label CreateLabel(string text, float size, FontStyle style, Color color) => new()
  {
    Text = text,
    Font = new Font("Segoe UI Variable Text", size, style, GraphicsUnit.Point),
    ForeColor = color,
    BackColor = Color.Transparent,
  };

  private static string CompactPath(string path)
  {
    var desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
    return path.StartsWith(desktop, StringComparison.OrdinalIgnoreCase)
      ? Copy("桌面", "Desktop") + path[desktop.Length..]
      : path;
  }

  private static bool IsInsideDirectory(string path, string directory)
  {
    var relative = Path.GetRelativePath(Path.GetFullPath(directory), Path.GetFullPath(path));
    return !Path.IsPathRooted(relative) &&
      !relative.Equals("..", StringComparison.Ordinal) &&
      !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal);
  }

  private static string GetAvailableDestination(string directory, string fileName)
  {
    var destination = Path.Combine(directory, fileName);
    if (!File.Exists(destination))
    {
      return destination;
    }

    var stem = Path.GetFileNameWithoutExtension(fileName);
    var extension = Path.GetExtension(fileName);
    for (var index = 2; index < 10_000; index++)
    {
      destination = Path.Combine(directory, $"{stem} ({index}){extension}");
      if (!File.Exists(destination))
      {
        return destination;
      }
    }
    throw new IOException(Copy($"无法为壁纸生成可用文件名：{fileName}", $"Could not find an available filename for wallpaper: {fileName}"));
  }

  private static Icon LoadBrandIcon(int size)
  {
    using var stream = typeof(MainForm).Assembly.GetManifestResourceStream("CodexDreamSkin.Brand.ico")
      ?? throw new InvalidOperationException(Copy("缺少 Codex 动态壁纸图标。", "The Codex Dynamic Skin icon is missing."));
    return new Icon(stream, size, size);
  }

  private static void SetDarkTitleBar(IntPtr handle)
  {
    if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
    {
      return;
    }
    var enabled = 1;
    DwmSetWindowAttribute(handle, 20, ref enabled, sizeof(int));
  }

  [DllImport("dwmapi.dll")]
  private static extern int DwmSetWindowAttribute(
    IntPtr window,
    int attribute,
    ref int value,
    int valueSize);

  [DllImport("user32.dll", ExactSpelling = true)]
  private static extern int GetSystemMetricsForDpi(int index, uint dpi);

  private sealed class DarkColorTable : ProfessionalColorTable
  {
    public override Color ToolStripDropDownBackground => SurfaceRaised;
    public override Color ImageMarginGradientBegin => SurfaceRaised;
    public override Color ImageMarginGradientMiddle => SurfaceRaised;
    public override Color ImageMarginGradientEnd => SurfaceRaised;
    public override Color MenuItemSelected => SurfaceHover;
    public override Color MenuItemBorder => SurfaceHover;
    public override Color SeparatorDark => Color.FromArgb(68, 72, 84);
    public override Color SeparatorLight => Color.FromArgb(68, 72, 84);
  }
}
