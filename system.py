"""What differs between macOS, Windows and Linux: folders, time zone, language, notifications, long paths."""
import datetime
import os
import subprocess
import sys
import zoneinfo
from pathlib import Path

MAC, WINDOWS = sys.platform == 'darwin', os.name == 'nt'
HOME = Path.home()
# Keeps console windows from flashing up, because the server itself runs without one.
QUIET = {'creationflags': subprocess.CREATE_NO_WINDOW} if WINDOWS else {}


def folder(name, default):
    """A folder named in the environment, or the usual place below the home folder."""
    value = os.environ.get(name, '')
    return Path(value) if os.path.isabs(value) else HOME/default


def app_folders(name):
    """Where a desktop app may keep its data. The first one is the usual place."""
    if MAC:
        return [HOME/'Library/Application Support'/name]
    if not WINDOWS:
        return [folder('XDG_CONFIG_HOME', '.config')/name]
    # Apps from the Microsoft Store write to a folder of their own package.
    packages = folder('LOCALAPPDATA', 'AppData/Local')/'Packages'
    return [folder('APPDATA', 'AppData/Roaming')/name, *sorted(packages.glob(f'{name.split("-")[0]}_*/LocalCache/Roaming/{name}'))]


def install_folder():
    if MAC:
        return HOME/'Library/Application Support/AI Token Monitor'
    if WINDOWS:
        return folder('LOCALAPPDATA', 'AppData/Local')/'AI Token Monitor'
    return folder('XDG_DATA_HOME', '.local/share')/'ai-token-monitor'


def utf8():
    """Pipes on Windows use an old code page unless told otherwise."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if stream:
            stream.reconfigure(encoding='utf-8', errors='replace')


def reach(path):
    """Windows refuses paths over 260 characters without this prefix."""
    path = str(path)
    if not WINDOWS or len(path) < 240 or path.startswith('\\\\'):
        return path
    return '\\\\?\\'+os.path.abspath(path)


def walk(root):
    """os.walk that ignores folders removed during the scan and follows long Windows paths."""
    if not WINDOWS:
        yield from os.walk(root, onerror=lambda error: None)
        return
    prefix = '\\\\?\\'
    top = os.path.abspath(root)
    for place, dirs, names in os.walk(top if top.startswith('\\\\') else prefix+top, onerror=lambda error: None):
        yield place[len(prefix):] if place.startswith(prefix) else place, dirs, names


class SystemZone(datetime.tzinfo):
    """The clock of this computer, for systems that do not name their time zone. Knows daylight saving time."""
    def fromutc(self, moment):
        return moment.replace(tzinfo=datetime.timezone.utc).astimezone().replace(tzinfo=self)

    def utcoffset(self, moment):
        return (moment.replace(tzinfo=None) if moment else datetime.datetime.now()).astimezone().utcoffset()

    def dst(self, moment):
        return None

    def tzname(self, moment):
        return None


def local_zone():
    """The zone of this computer. Days and hours follow its clock."""
    names = [os.environ.get('MONITOR_TZ')]
    if not WINDOWS and not os.environ.get('TZ'):
        names.append(os.path.realpath('/etc/localtime').partition('zoneinfo/')[2])
    for name in filter(None, names):
        try:
            return zoneinfo.ZoneInfo(name)
        except (ValueError, OSError, zoneinfo.ZoneInfoNotFoundError):
            pass
    return SystemZone()


def language():
    """'zh' or 'en', from the language of the system."""
    try:
        if MAC:
            first = subprocess.run(['defaults', 'read', '-g', 'AppleLanguages'], capture_output=True, text=True, timeout=5).stdout
            return 'zh' if '"zh' in first.split(',')[0] else 'en'
        if WINDOWS:
            import ctypes
            return 'zh' if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3ff == 4 else 'en'
    except (OSError, AttributeError, subprocess.SubprocessError):
        return 'zh'
    first = next(filter(None, map(os.environ.get, ('LC_ALL', 'LC_MESSAGES', 'LANG'))), '')
    return 'zh' if first.startswith('zh') else 'en'


# The texts arrive as environment variables, so nothing in them can become part of the script.
TOAST = r"""
[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
$xml=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text=$xml.GetElementsByTagName('text')
[void]$text.Item(0).AppendChild($xml.CreateTextNode($env:MONITOR_TITLE))
[void]$text.Item(1).AppendChild($xml.CreateTextNode($env:MONITOR_TEXT))
$app='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
"""


def notify(title, text):
    """Show a system notification. Returns False when the system has no way to do it."""
    env = None
    if MAC:
        script = 'on run argv\ndisplay notification (item 2 of argv) with title "AI Token Monitor" subtitle (item 1 of argv)\nend run'
        command = ['osascript', '-e', script, title, text]
    elif WINDOWS:
        command = ['powershell', '-NoProfile', '-NonInteractive', '-Command', TOAST]
        env = {**os.environ, 'MONITOR_TITLE': 'AI Token Monitor · '+title, 'MONITOR_TEXT': text}
    else:
        command = ['notify-send', '-a', 'AI Token Monitor', '--', title, text]
    try:
        return not subprocess.run(command, timeout=30, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, **QUIET).returncode
    except (OSError, subprocess.SubprocessError):
        return False
