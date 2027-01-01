# 앱이 묻지 않고 실행하는 파이썬을 지켜보는 지킴이입니다(초안: 제미나이, 검토·수정: Claude, 2026-12-23).
# 앱이 run·python 도구로 띄우는 파이썬에만 PYTHONPATH로 끼워 넣습니다. PPADA_GUARD_ROOT가 없으면 아무 일도 하지 않습니다.
#   읽기          어디든 허용
#   쓰기·지우기   작업 폴더와 임시 폴더만. 작업 폴더에 원래 있던 파일은 바꾸기 전에 사본을 남깁니다(채팅의 "실행 취소"로 되돌림).
#   인터넷        공개 주소를 읽기만(GET·HEAD)
#   다른 프로그램 파이썬과 ffmpeg 같은 변환 도구만
# 그 밖의 일은 하지 않고 PermissionError를 일으킵니다. 앱은 까닭을 AI에게 알려 다른 방법을 쓰게 하고, 꼭 필요하면 그때 사용자에게 묻습니다.
# 한계: C로 만든 부품(ctypes·OpenCV·PyMuPDF 등)이 직접 여는 파일은 보이지 않습니다. 그래서 앱이 명령에 적힌 파일을 미리 한 번 더 보관합니다.
import os
import sys


def _ppada_original():
    """PC에 원래 있던 sitecustomize가 있으면 그것도 실행합니다(PYTHONPATH가 앞이라 가려지므로)."""
    here = os.path.normcase(os.path.dirname(os.path.abspath(__file__)))
    for entry in list(sys.path):
        if not entry or os.path.normcase(os.path.abspath(entry)) == here:
            continue
        for found in (os.path.join(entry, 'sitecustomize.py'), os.path.join(entry, 'sitecustomize', '__init__.py')):
            if os.path.isfile(found):
                try:
                    import importlib.util
                    spec = importlib.util.spec_from_file_location('_ppada_original_sitecustomize', found)
                    spec.loader.exec_module(importlib.util.module_from_spec(spec))
                except Exception:
                    pass
                return


_ppada_original()


def _ppada_guard(root, store, allow):
    from _thread import _local, allocate_lock

    windows = os.name == 'nt'
    busy = _local()
    lock = allocate_lock()
    kept = set()  # 이미 보관했거나 이번 실행에서 새로 만든 파일
    used = {'count': 0, 'bytes': 0}
    MAX_COUNT, MAX_BYTES, MAX_MOVE = 2000, 500 * 1024 * 1024, 100 * 1024 * 1024

    def text(value):
        value = os.fspath(value)
        return os.fsdecode(value) if isinstance(value, bytes) else value

    def norm(value, link=False):
        """비교용 실제 경로. link=True면 마지막 이름은 연결을 따라가지 않습니다(지우기·이름 바꾸기는 연결 자체에 하는 일)."""
        value = os.path.abspath(text(value))
        if windows and value.startswith('\\\\?\\') and not value.upper().startswith('\\\\?\\UNC\\'):
            value = value[4:]
        if link:
            parent, name = os.path.split(value)
            value = os.path.join(os.path.realpath(parent), name) if name else os.path.realpath(value)
        else:
            value = os.path.realpath(value)
        if windows and value.startswith('\\\\?\\') and not value.upper().startswith('\\\\?\\UNC\\'):
            value = value[4:]
        return os.path.normcase(value)

    def under(value, base):
        return bool(base) and (value == base or value.startswith(base if base.endswith(os.sep) else base + os.sep))

    ROOT, STORE = norm(root), norm(store) if store else ''
    ALLOW = [norm(item) for item in allow.split('|') if item.strip()]
    TEMP = []
    for item in [os.environ.get(name) for name in ('TEMP', 'TMP', 'TMPDIR')] + ([] if windows else ['/tmp', '/var/tmp']):
        if item and norm(item) not in TEMP:
            TEMP.append(norm(item))
    # 글꼴 목록, 내려받은 부품처럼 라이브러리가 스스로 쓰는 자리
    CACHES = []
    home = os.path.expanduser('~')
    for base, names in ((home, ('.matplotlib', '.cache', '.fontconfig', '.local/share/uv', '.config/matplotlib')),
                        (os.environ.get('LOCALAPPDATA'), ('matplotlib', 'fontconfig', 'uv', 'pip/cache', 'numba', 'pypdfium2')),
                        (os.environ.get('APPDATA'), ('matplotlib', 'uv')),
                        (os.environ.get('MPLCONFIGDIR'), ('',)), (os.environ.get('UV_CACHE_DIR'), ('',)), (os.environ.get('XDG_CACHE_HOME'), ('',))):
        if base:
            CACHES.extend(norm(os.path.join(base, *name.split('/'))) for name in names)

    def device(value):
        name = text(value).replace('/', '\\').lower()
        if not windows:
            return name.startswith(('\\dev\\null', '\\dev\\tty', '\\dev\\std', '\\dev\\fd', '\\dev\\shm', '\\proc\\self\\fd'))
        if name.startswith('\\\\.\\'):
            return name[4:].split('\\')[0] in ('nul', 'con', 'conin$', 'conout$', 'pipe')
        return name.rsplit('\\', 1)[-1].split('.')[0].rstrip(' :') in ('nul', 'con', 'conin$', 'conout$')

    def zone(value):
        if STORE and under(value, STORE):
            return 'store'
        if under(value, ROOT) or any(under(value, item) for item in ALLOW):
            return 'root'
        if any(under(value, item) for item in TEMP):
            return 'temp'
        if any(under(value, item) for item in CACHES) or os.sep + '__pycache__' + os.sep in value and '.pyc' in value.rsplit(os.sep, 1)[-1]:
            return 'cache'
        return 'outside'

    def note(name, **fields):
        if not STORE:
            return
        line = '{' + ','.join('"%s":"%s"' % (key, str(value).replace('\\', '\\\\').replace('"', '\\"').replace('\n', ' ').replace('\r', ' ').replace('\t', ' '))
                              for key, value in fields.items()) + '}\n'
        try:
            handle = os.open(os.path.join(STORE, name), os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, 'O_BINARY', 0))
            try:
                os.write(handle, line.encode('utf-8', 'replace'))
            finally:
                os.close(handle)
        except OSError:
            pass

    def stop(kind, target):
        target = str(target).replace('|', '/').replace(']]', '] ]')[:300]
        note('막음.jsonl', kind=kind, target=target)
        raise PermissionError('[[PPADA-확인필요|%s|%s]]' % (kind, target))

    def keep(value, act, name=None):
        """작업 폴더의 파일을 처음 바꾸기 직전에 한 번만 사본을 남깁니다. 없던 파일이면 새로 만든 것으로 적어 둡니다."""
        name = name or norm(value, True)
        if zone(name) != 'root':
            return
        with lock:
            if name in kept:
                return
            try:
                info = os.lstat(value)
            except OSError:
                kept.add(name)
                if act != 'delete':
                    note('기록.jsonl', act='create', path=os.path.abspath(text(value)))
                return
            if info.st_mode & 0o170000 != 0o100000:  # 폴더나 연결은 사본을 만들지 않습니다
                return
            if not STORE:
                stop(act, value)
            if used['count'] >= MAX_COUNT or used['bytes'] + info.st_size > MAX_BYTES:
                stop(act, '%s (한 번에 되돌릴 수 있는 양을 넘음)' % text(value))
            copy = os.path.join(STORE, '%d-%s-%s' % (os.getpid(), os.urandom(4).hex(), os.path.basename(text(value))[-80:]))
            try:
                with open(value, 'rb') as source, open(copy, 'wb') as target:
                    while True:
                        block = source.read(1 << 20)
                        if not block:
                            break
                        target.write(block)
            except OSError:
                stop(act, '%s (바꾸기 전 사본을 만들지 못함)' % text(value))
            used['count'] += 1
            used['bytes'] += info.st_size
            kept.add(name)
            note('기록.jsonl', act=act, path=os.path.abspath(text(value)), copy=copy)

    def writing(value, link=False):
        if value is None or isinstance(value, int) or device(value):
            return
        name = norm(value, link)
        if zone(name) in ('outside', 'store'):
            stop('write', text(value))
        keep(value, 'write', name)

    def on_open(args):
        path, mode, flags = args[0], args[1] if len(args) > 1 else None, args[2] if len(args) > 2 else None
        if isinstance(mode, str) and mode:
            wants = any(letter in mode for letter in 'wax+')
        else:
            wants = isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
        if wants:
            writing(path)

    def inner(args, index):
        """폴더째 지우는 함수가 안에서 부른 것이면 이미 검사했습니다(리눅스의 dir_fd)."""
        return len(args) > index and isinstance(args[index], int) and args[index] >= 0

    def on_remove(args):
        if inner(args, 1):
            return
        name = norm(args[0], True)
        if zone(name) in ('outside', 'store'):
            stop('delete', text(args[0]))
        keep(args[0], 'delete', name)

    def on_rmdir(args):
        if inner(args, 1):
            return
        name = norm(args[0], True)
        if zone(name) in ('outside', 'store') or name == ROOT:
            stop('delete', text(args[0]))

    def on_rmtree(args):
        on_rmdir(args)
        if zone(norm(args[0], True)) != 'root':
            return
        files, size = [], 0
        for folder, _folders, names in os.walk(text(args[0])):
            for item in names:
                full = os.path.join(folder, item)
                files.append(full)
                try:
                    size += os.lstat(full).st_size
                except OSError:
                    pass
        if used['count'] + len(files) > MAX_COUNT or used['bytes'] + size > MAX_BYTES:
            stop('delete', '%s (파일 %d개, 한 번에 되돌릴 수 있는 양을 넘음)' % (text(args[0]), len(files)))
        for full in files:
            keep(full, 'delete')

    def on_rename(args):
        source, target = text(args[0]), text(args[1])
        old, new = norm(source, True), norm(target, True)
        if zone(old) in ('outside', 'store') or old == ROOT:
            stop('write', source)
        if zone(new) in ('outside', 'store'):
            stop('write', target)
        keep(target, 'write', new)
        if zone(old) != 'root' or old in kept:
            return
        try:
            small = os.path.isfile(source) and os.path.getsize(source) <= MAX_MOVE
        except OSError:
            small = False
        if small:
            keep(source, 'delete', old)
        else:
            note('기록.jsonl', act='rename', path=os.path.abspath(source), to=os.path.abspath(target))

    def on_mkdir(args):
        if inner(args, 2) or os.path.isdir(args[0]):  # 이미 있는 폴더면 아무 일도 일어나지 않습니다(makedirs exist_ok)
            return
        if zone(norm(args[0])) in ('outside', 'store'):
            stop('write', text(args[0]))

    def on_create_file(args):  # _winapi.CreateFile(이름, 권한, …)
        if len(args) > 1 and isinstance(args[1], int) and args[1] & 0x40000000 or len(args) > 3 and args[3] in (1, 2, 4, 5):
            writing(args[0])

    def on_sqlite(args):
        value = args[0] if args else ''
        value = text(value) if isinstance(value, (str, bytes)) or hasattr(value, '__fspath__') else ''
        if not value or ':memory:' in value or value.startswith('file:') and ('mode=ro' in value or 'immutable=1' in value or 'mode=memory' in value):
            return
        writing(value[5:].split('?')[0] if value.startswith('file:') else value)

    # ── 다른 프로그램 ──
    PYTHONS = ('python', 'python3', 'pythonw', 'py')
    TOOLS = PYTHONS + ('ffmpeg', 'ffprobe', 'tesseract', 'pdftotext', 'pdftoppm', 'pdfinfo', 'soffice', 'soffice.bin', 'libreoffice', 'uv', 'fc-list')

    def words(line):
        """명령줄을 낱말로 나눕니다. Windows에서는 subprocess가 명령줄 전체를 글자 하나로 넘깁니다."""
        if not isinstance(line, (str, bytes)):
            return [text(item) for item in line or []]
        out, word, quoted, started = [], '', False, False
        for letter in text(line):
            if letter == '"':
                quoted, started = not quoted, True
            elif letter in ' \t' and not quoted:
                if started:
                    out.append(word)
                word, started = '', False
            else:
                word, started = word + letter, True
        return out + [word] if started else out

    def program(value):
        name = text(value).strip().strip('"').replace('\\', '/').rsplit('/', 1)[-1].lower()
        return name[:-4] if name.endswith('.exe') else name

    def on_popen(args):
        line = words(args[1] if len(args) > 1 else None)
        name = program(args[0] if args and args[0] else line[0] if line else '')
        base = name.rstrip('0123456789.') if name.startswith('python') else name
        rest = line[1:]
        if name == 'uname' or name == 'cmd' and ' '.join(rest).strip().lower() in ('/c ver', '/c "ver"'):  # 파이썬이 Windows 버전을 알아보는 명령
            return
        if base not in TOOLS and name not in TOOLS:
            stop('run', name or '(알 수 없는 프로그램)')
        if base in PYTHONS and any(item[:1] == '-' and item[1:2] != '-' and item[1:].isalpha() and set(item[1:]) & set('IES') for item in rest[:3]):
            stop('run', '지킴이를 끄는 파이썬 옵션')
        if name == 'uv' and (not rest or rest[0] not in ('run', '--version', 'cache')):
            stop('run', 'uv ' + ' '.join(rest[:2]))
        if name == 'ffmpeg' and rest and os.path.isabs(rest[-1]):
            writing(rest[-1])

    def on_system(args):
        line = text(args[0]).strip().lower() if args and isinstance(args[0], (str, bytes)) else ''
        if line and line.replace(' ', '') not in ('cls', 'clear', 'chcp65001', 'chcp65001>nul', 'chcp65001>nul2>&1', 'color'):
            stop('run', line[:120])

    def on_kill(args):
        if not args or args[0] != os.getpid():
            stop('run', '다른 프로그램 끄기')

    # ── 인터넷 ──
    def caller():
        frame = sys._getframe(1)
        while frame is not None:
            name = frame.f_globals.get('__name__') or ''
            if name == 'http.client' or name.endswith('urllib3.connection'):
                return 'http'
            if name == 'socket' and frame.f_code.co_name in ('socketpair', '_fallback_socketpair'):
                return 'pair'
            frame = frame.f_back
        return ''

    def public(host):
        try:
            address = __import__('ipaddress').ip_address(text(host).split('%')[0])
        except ValueError:
            return False
        return address.is_global and not address.is_multicast

    def on_connect(args):
        address = args[1] if len(args) > 1 else None
        how = caller()
        if how == 'pair':
            return
        if not isinstance(address, tuple) or len(address) < 2:
            stop('network', address)
        if how != 'http':
            stop('network', '%s:%s' % (address[0], address[1]))
        if not public(address[0]):
            stop('network', '%s:%s (이 PC나 집 안 네트워크)' % (address[0], address[1]))

    def on_bind(args):
        address = args[1] if len(args) > 1 else None
        if isinstance(address, tuple) and address and text(address[0]) not in ('127.0.0.1', '::1', 'localhost'):
            stop('network', '밖에서 들어오는 연결 열기')

    def on_send(args):
        data = args[1] if len(args) > 1 else b''
        head = bytes(data[:65536]) if isinstance(data, (bytes, bytearray, memoryview)) else b''
        if not head.startswith((b'GET ', b'HEAD ')):
            stop('network', '자료 보내기(%s)' % (head.split(b' ')[0][:12].decode('ascii', 'replace') if head[:1].isalpha() else '본문'))
        for line in head.split(b'\r\n\r\n')[0].lower().split(b'\r\n')[1:]:
            if line.startswith(b'transfer-encoding:') or line.startswith(b'content-length:') and line.split(b':')[1].strip() != b'0':
                stop('network', '본문이 있는 요청')

    def on_request(args):
        method = str(args[3]).upper() if len(args) > 3 and args[3] else ''
        if len(args) > 1 and args[1] is not None or method and method not in ('GET', 'HEAD'):
            stop('network', '자료 보내기 ' + str(args[0])[:160])

    def refuse(kind, label=None):
        return lambda args: stop(kind, label or ' '.join(str(item) for item in args[:2])[:200])

    # 다른 앱의 화면을 움직이거나 메일·파일을 직접 보내는 부품
    REMOTE = {'win32com': '다른 앱 조종(win32com)', 'comtypes': '다른 앱 조종(comtypes)', 'pyautogui': '화면 조작', 'pywinauto': '화면 조작', 'pynput': '화면 조작',
              'keyboard': '화면 조작', 'mouse': '화면 조작', 'smtplib': '메일 보내기', 'ftplib': '파일 보내기', 'telnetlib': '원격 접속', 'paramiko': '원격 접속',
              'aiohttp': '인터넷 연결(aiohttp)', 'httpx': '인터넷 연결(httpx)', 'websockets': '인터넷 연결', 'websocket': '인터넷 연결'}

    def on_import(args):
        name = str(args[0]).split('.')[0] if args else ''
        if name in REMOTE and name not in sys.modules:
            frame = sys._getframe(1)
            # 라이브러리가 "있으면 쓰려고" 불러 보는 것은 없는 것처럼 넘기고, 사용자 코드가 직접 부를 때만 막은 일로 적습니다.
            while frame is not None and (frame.f_globals.get('__name__') or '').split('.')[0] in ('importlib', '_frozen_importlib', '_frozen_importlib_external', 'sitecustomize', '_ppada_original_sitecustomize'):
                frame = frame.f_back
            if frame is None or frame.f_globals.get('__name__') == '__main__':
                stop('network' if '연결' in REMOTE[name] or '보내기' in REMOTE[name] or '접속' in REMOTE[name] else 'run', REMOTE[name])
            raise ImportError('이 실행에서는 쓰지 않는 부품입니다: ' + name)

    handlers = {
        'open': on_open, 'os.remove': on_remove, 'os.rmdir': on_rmdir, 'shutil.rmtree': on_rmtree, 'os.rename': on_rename, 'os.mkdir': on_mkdir,
        'os.truncate': lambda args: writing(args[0]), 'os.link': lambda args: writing(args[1], True), 'os.symlink': lambda args: writing(args[1], True),
        '_winapi.CopyFile2': lambda args: writing(args[1]), '_winapi.CreateFile': on_create_file, '_winapi.CreateJunction': lambda args: writing(args[1], True),
        'sqlite3.connect': on_sqlite,
        'subprocess.Popen': on_popen, 'os.system': on_system, 'os.exec': lambda args: on_popen((args[0], args[1])), 'os.posix_spawn': lambda args: on_popen((args[0], args[1])),
        'os.spawn': lambda args: on_popen((args[1], args[2])), 'os.kill': on_kill,
        'os.startfile': refuse('run', '파일을 창으로 열기'), 'os.startfile/2': refuse('run', '파일을 창으로 열기'), 'webbrowser.open': refuse('run', '웹 브라우저 열기'),
        'socket.connect': on_connect, 'socket.bind': on_bind, 'socket.sendto': refuse('network', '자료 보내기'), 'socket.sendmsg': refuse('network', '자료 보내기'),
        'http.client.send': on_send, 'urllib.Request': on_request, 'import': on_import,
    }
    for name in ('SetValue', 'DeleteKey', 'DeleteValue', 'CreateKey', 'SaveKey', 'LoadKey', 'DisableReflectionKey', 'EnableReflectionKey'):
        handlers['winreg.' + name] = refuse('registry', 'Windows 설정(레지스트리) 바꾸기')

    def hook(event, args):
        handler = handlers.get(event)
        if handler is None or getattr(busy, 'on', False):
            return
        busy.on = True
        try:
            handler(args)
        finally:
            busy.on = False

    note('작동.txt', python=sys.version.split()[0])
    sys.addaudithook(hook)


if os.environ.get('PPADA_GUARD_ROOT', '').strip():
    _ppada_guard(os.environ['PPADA_GUARD_ROOT'].strip(), os.environ.get('PPADA_GUARD_STORE', '').strip(), os.environ.get('PPADA_GUARD_ALLOW', ''))
