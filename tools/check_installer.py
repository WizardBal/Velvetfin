"""Run the real installer in disposable directories with Docker/ownership service shims."""
from pathlib import Path
import hashlib,json,os,re,shutil,subprocess,sys,tempfile,unittest,zipfile
from test_result_receipt import ReceiptResult
from legacy_archive import LEGACY_DLL_MEMBER, LEGACY_FOLDER, LEGACY_ZIP_SHA256, write_legacy_nested_zip
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'.test-results'
OUT.mkdir(exist_ok=True)
SCRIPT=ROOT/'plugin/package/install-velvetfin.sh'
BASH=shutil.which('bash') if os.name!='nt' else 'C:/Program Files/Git/bin/bash.exe'
if not BASH or not Path(BASH).is_file():sys.exit('Installer checks require Bash (Git for Windows Bash is supported).')
def assert_lf(path):
    if b'\r' in Path(path).read_bytes():
        raise AssertionError('Installer contains CR line endings: ' + str(path))
class Installer(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='installer-',dir=OUT)
        self.root=Path(self.temp.name).resolve()
        assert self.root.is_relative_to(ROOT)
        self.bin=self.root/'bin';self.bin.mkdir()
        self.config=self.root/'config';self.config.mkdir()
        self.discovery=self.root/'discovery';self.discovery.mkdir()
        (self.root/'tmp').mkdir()
        self.env={**os.environ,'PATH':str(self.bin)+os.pathsep+os.environ['PATH'],'MQ_TEST_UID':'0','MQ_TEST_CONTAINERS':'ix-jellyfin-jellyfin-1','MQ_TEST_CONFIG':self.config.as_posix(),'MQ_TEST_DISCOVERY':self.discovery.as_posix(),'MQ_TEST_RESTARTS':(self.root/'restarts').as_posix(),'TMPDIR':(self.root/'tmp').as_posix(),'MSYS_NO_PATHCONV':'1'}
        self.env['MQ_TEST_CHOWN']=(self.root/'ownership').as_posix()
        self.mvlog=self.root/'mv-log';self.chmodlog=self.root/'chmod-log'
        self.env['MQ_TEST_MVLOG']=self.mvlog.as_posix();self.env['MQ_TEST_CHMODLOG']=self.chmodlog.as_posix()
        self.script=SCRIPT
        self.env.pop('VELVETFIN_CONTAINER',None)
        self.env.pop('MSYS_NO_PATHCONV',None)
        self.env['MQ_TEST_BIN']=('/'+self.bin.drive[0].lower()+self.bin.as_posix()[2:]) if os.name=='nt' else self.bin.as_posix()
        scripts={
            'id':'printf "%s\\n" "$MQ_TEST_UID"',
            'chown':'printf \'%s\\n\' \"$*\" >> \"$MQ_TEST_CHOWN\"',
            'cp':'if [ \"${MQ_TEST_FAIL_COPY:-0}\" = 1 ]; then echo copy-failed >&2; exit 1; fi; exec /usr/bin/cp \"$@\"',
            'mv':'printf \'%s\\t%s\\n\' \"$1\" \"$2\" >> \"$MQ_TEST_MVLOG\"; if [ \"${MQ_TEST_FAIL_RENAME:-0}\" = 1 ] && [[ \"$1\" = */plugin.new && \"$2\" = */plugins/Velvetfin_* ]]; then echo rename-failed >&2; exit 1; fi; exec /usr/bin/mv \"$@\"',
            'chmod':'printf \'%s\\n\' \"$*\" >> \"$MQ_TEST_CHMODLOG\"; exec /usr/bin/chmod \"$@\"',
            'docker':'''case "$1" in
    ps) printf '%s\\n' "$MQ_TEST_CONTAINERS" ;;
    inspect)
        if [[ "$3" == *'.RW'* && "${MQ_TEST_CONFIG_RW:-true}" == false ]]; then exit 0; fi
        printf '%s\\n' "$MQ_TEST_CONFIG" ;;
    restart) printf '%s\\n' "$2" >> "$MQ_TEST_RESTARTS" ;;
    *) exit 1 ;;
esac''',
            'find':'if [ "$1" = /mnt ]; then shift; /usr/bin/find "$MQ_TEST_DISCOVERY" "$@"; exit "${MQ_TEST_FIND_STATUS:-0}"; else exec /usr/bin/find "$@"; fi',
            'python3':'exec '+"'"+sys.executable.replace('\\','/')+"'"+' "$@"'
        }
        for name,body in scripts.items():
            file=self.bin/name;file.write_text('#!/usr/bin/env bash\n'+body+'\n',encoding='utf-8',newline='\n');file.chmod(0o755)
    def tearDown(self):
        assert self.root.is_relative_to(OUT.resolve())
        self.temp.cleanup()
    def package(self,name='Velvetfin-1.2.0.13.zip',valid=True):
        file=self.discovery/name;file.parent.mkdir(parents=True,exist_ok=True)
        version=re.search(r'(\d+\.\d+\.\d+\.\d+)',file.name)
        folder='Velvetfin_'+(version.group(1) if version else '1.2.0.13')
        with zipfile.ZipFile(file,'w') as archive:archive.writestr(folder+'/Jellyfin.Plugin.Velvetfin.dll' if valid else 'not-a-plugin.txt',b'installer-test')
        return file
    def flat_package(self,version='1.3.0.0',metadata=None):
        file=self.discovery/'Velvetfin-1.3.0.0.zip'
        if metadata is None:
            metadata={'name':'Velvetfin','guid':'7ec9b8b8-51c5-4462-bad0-63ba142c905e','version':version,'imagePath':'logo.png'}
        with zipfile.ZipFile(file,'w') as archive:
            archive.writestr('Jellyfin.Plugin.Velvetfin.dll',b'flat-installer-test')
            archive.writestr('meta.json',json.dumps(metadata))
            archive.writestr('logo.png',b'logo')
            archive.writestr('LICENSE',b'license')
            archive.writestr('Inter-font-license.txt',b'font-license')
        return file
    def run_installer(self,*args):return subprocess.run([BASH,'-c','export PATH="$MQ_TEST_BIN:$PATH"; exec bash "$@"','velvetfin-test',self.script.as_posix(),*map(str,args)],env=self.env,cwd=ROOT,text=True,encoding='utf-8',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    def test_explicit_archive_replaces_only_its_version_and_preserves_older_installs(self):
        archive=self.package();old=self.config/'plugins/Velvetfin_1.2.0.12';old.mkdir(parents=True);(old/'old.dll').write_text('old')
        same=self.config/'plugins/Velvetfin_1.2.0.13';same.mkdir();(same/'obsolete').write_text('old')
        result=self.run_installer(archive);self.assertEqual(result.returncode,0,result.stdout)
        self.assertEqual((same/'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),b'installer-test');self.assertFalse((same/'obsolete').exists());self.assertTrue((old/'old.dll').exists());self.assertIn('Jellyfin removes older Velvetfin folders when it starts',result.stdout);self.assertEqual((self.root/'restarts').read_text().strip(),'ix-jellyfin-jellyfin-1')
    def test_discovery_excludes_the_source_archive(self):
        self.package('Velvetfin-source-9999.zip',False);self.package();result=self.run_installer();self.assertEqual(result.returncode,0,result.stdout);self.assertIn('Using '+str(self.discovery).replace('\\','/')+'/Velvetfin-1.2.0.13.zip',result.stdout)
    def test_source_only_and_missing_archives_fail_without_restart(self):
        self.package('Velvetfin-source-9999.zip',False)
        for args in [[],[self.discovery/'missing.zip']]:
            result=self.run_installer(*args);self.assertNotEqual(result.returncode,0);self.assertIn("Couldn't find",result.stdout)
        self.assertFalse((self.root/'restarts').exists())
    def test_non_root_or_absent_jellyfin_fail_without_mutation(self):
        archive=self.package();self.env['MQ_TEST_UID']='1000';result=self.run_installer(archive);self.assertIn('Please run this with sudo',result.stdout);self.assertNotEqual(result.returncode,0)
        self.env['MQ_TEST_UID']='0';self.env['MQ_TEST_CONTAINERS']='';result=self.run_installer(archive);self.assertIn("isn't running",result.stdout);self.assertNotEqual(result.returncode,0);self.assertFalse((self.root/'restarts').exists())
    def test_ambiguous_containers_require_an_explicit_choice(self):
        # proves: VF-0320
        archive=self.package()
        second=self.root/'second-config';second.mkdir()
        settings=Path('plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')
        installed=Path('plugins/Velvetfin_1.2.0.13/Jellyfin.Plugin.Velvetfin.dll')
        for config,label in [(self.config,b'first'),(second,b'second')]:
            (config/settings).parent.mkdir(parents=True)
            (config/settings).write_bytes(label+b' settings')
            (config/installed).parent.mkdir()
            (config/installed).write_bytes(label+b' DLL')
        def files(config):
            return {p.relative_to(config):p.read_bytes() for p in config.rglob('*') if p.is_file()}
        first_before,second_before=files(self.config),files(second)
        docker_log=self.root/'docker.log'
        self.env.update(MQ_TEST_DOCKER_LOG=docker_log.as_posix(),MQ_TEST_SECOND_CONFIG=second.as_posix())
        (self.bin/'docker').write_text('''#!/usr/bin/env bash
case "$1" in
    ps) printf 'ps\\n' >> "$MQ_TEST_DOCKER_LOG"; printf '%s\\n' jellyfin-one jellyfin-two ;;
    inspect)
        printf 'inspect %s\\n' "${@: -1}" >> "$MQ_TEST_DOCKER_LOG"
        case "${@: -1}" in
            jellyfin-one) printf '%s\\n' "$MQ_TEST_CONFIG" ;;
            jellyfin-two) printf '%s\\n' "$MQ_TEST_SECOND_CONFIG" ;;
            *) exit 1 ;;
        esac ;;
    restart) printf 'restart %s\\n' "$2" >> "$MQ_TEST_DOCKER_LOG" ;;
    *) exit 1 ;;
esac
''',encoding='utf-8',newline='\n')
        result=self.run_installer(archive)
        self.assertNotEqual(result.returncode,0,result.stdout)
        self.assertIn('multiple Jellyfin',result.stdout)
        self.assertIn('VELVETFIN_CONTAINER=<name>',result.stdout)
        self.assertEqual(docker_log.read_text().splitlines(),['ps'])
        self.assertEqual(files(self.config),first_before)
        self.assertEqual(files(second),second_before)
        self.assertFalse(self.mvlog.exists())
        self.assertFalse(self.chmodlog.exists())
        self.env['VELVETFIN_CONTAINER']='jellyfin-two'
        result=self.run_installer(archive)
        self.assertEqual(result.returncode,0,result.stdout)
        self.assertEqual(files(self.config),first_before,'unselected container files changed')
        self.assertEqual(files(second),{**second_before,installed:b'installer-test'})
        self.assertEqual(docker_log.read_text().splitlines(),['ps','ps','inspect jellyfin-two','restart jellyfin-two'])
    def test_invalid_config_mount_and_wrong_zip_abort_before_restart(self):
        archive=self.package();self.env['MQ_TEST_CONFIG']='';result=self.run_installer(archive);self.assertIn("Couldn't find a writable /config mount",result.stdout);self.assertNotEqual(result.returncode,0)
        self.env['MQ_TEST_CONFIG']=self.config.as_posix();result=self.run_installer(self.package('Velvetfin-99.zip',False));self.assertIn("doesn't look like",result.stdout);self.assertNotEqual(result.returncode,0);self.assertFalse((self.root/'restarts').exists())
    def test_archive_with_two_plugin_folders_is_refused(self):
        archive=self.package()
        with zipfile.ZipFile(archive,'a') as out:out.writestr('Velvetfin_1.2.0.12/Jellyfin.Plugin.Velvetfin.dll',b'other')
        result=self.run_installer(archive);self.assertNotEqual(result.returncode,0);self.assertIn('expected exactly one Velvetfin_* folder',result.stdout)
        self.assertFalse((self.root/'restarts').exists());self.assertFalse(list((self.config/'plugins').glob('Velvetfin_*')))
    def test_flat_package_uses_metadata_version_and_preserves_settings(self):
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml';settings.parent.mkdir(parents=True);settings.write_text('saved settings')
        result=self.run_installer(self.flat_package('1.3.0.7'));self.assertEqual(result.returncode,0,result.stdout)
        installed=self.config/'plugins/Velvetfin_1.3.0.7'
        self.assertEqual((installed/'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),b'flat-installer-test')
        self.assertEqual((installed/'logo.png').read_bytes(),b'logo')
        self.assertEqual(settings.read_text(),'saved settings')
        self.assertEqual((self.root/'restarts').read_text().strip(),'ix-jellyfin-jellyfin-1')
    def test_flat_package_rejects_bad_metadata_before_mutation(self):
        correct={'name':'Velvetfin','guid':'7ec9b8b8-51c5-4462-bad0-63ba142c905e','version':'1.3.0.0','imagePath':'logo.png'}
        for metadata in [{**correct,'name':'Other'}, {**correct,'guid':'wrong'}, {**correct,'version':'../bad'}, {**correct,'version':'1.3.0.65536'}, {**correct,'imagePath':'../bad'}, {}, []]:
            with self.subTest(metadata=metadata):
                result=self.run_installer(self.flat_package(metadata=metadata))
                self.assertNotEqual(result.returncode,0,result.stdout);self.assertIn('valid Velvetfin metadata',result.stdout)
                self.assertFalse((self.root/'restarts').exists());self.assertFalse((self.config/'plugins').exists())
    def test_flat_package_rejects_mixed_layout_and_missing_metadata(self):
        archive=self.flat_package()
        with zipfile.ZipFile(archive,'a') as out:out.writestr('Velvetfin_1.3.0.0/Jellyfin.Plugin.Velvetfin.dll',b'other')
        result=self.run_installer(archive);self.assertNotEqual(result.returncode,0);self.assertIn('flat Velvetfin package',result.stdout)
        with zipfile.ZipFile(archive,'w') as out:out.writestr('Jellyfin.Plugin.Velvetfin.dll',b'only-dll')
        result=self.run_installer(archive);self.assertNotEqual(result.returncode,0);self.assertIn('flat Velvetfin package',result.stdout)
        self.assertFalse((self.root/'restarts').exists());self.assertFalse((self.config/'plugins').exists())
    def test_flat_package_rejects_missing_logo_before_mutation(self):
        archive=self.flat_package()
        with zipfile.ZipFile(archive) as source:
            dll=source.read('Jellyfin.Plugin.Velvetfin.dll');metadata=source.read('meta.json')
        with zipfile.ZipFile(archive,'w') as out:
            out.writestr('Jellyfin.Plugin.Velvetfin.dll',dll);out.writestr('meta.json',metadata)
        result=self.run_installer(archive)
        self.assertNotEqual(result.returncode,0,result.stdout);self.assertIn('flat Velvetfin package',result.stdout)
        self.assertFalse((self.root/'restarts').exists());self.assertFalse((self.config/'plugins').exists())
    def test_flat_package_rejects_unsafe_or_unexpected_members_before_mutation(self):
        original=self.flat_package()
        with zipfile.ZipFile(original) as archive:
            valid={name:archive.read(name) for name in archive.namelist()}
        installed=self.config/'plugins/Velvetfin_1.3.0.0';installed.mkdir(parents=True)
        (installed/'original.dll').write_bytes(b'prior-install')
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        settings.parent.mkdir();settings.write_bytes(b'prior-settings')
        link=zipfile.ZipInfo('logo.png');link.create_system=3;link.external_attr=0o120777 << 16
        cases=[('extra','unexpected.txt'),('traversal','../escape.txt'),('case-collision','META.JSON'),
               ('duplicate','meta.json'),('directory','unwanted/'),('symlink',link)]
        for label,extra in cases:
            with self.subTest(label=label):
                archive=self.discovery/(label+'.zip')
                with zipfile.ZipFile(archive,'w') as out:
                    for name,contents in valid.items():
                        if label!='symlink' or name!='logo.png':out.writestr(name,contents)
                    out.writestr(extra,b'bad')
                result=self.run_installer(archive)
                self.assertNotEqual(result.returncode,0,result.stdout);self.assertIn('flat Velvetfin package',result.stdout)
                self.assertFalse((self.root/'restarts').exists())
                self.assertEqual((installed/'original.dll').read_bytes(),b'prior-install')
                self.assertEqual(settings.read_bytes(),b'prior-settings')
                self.assertFalse((self.config/'escape.txt').exists())
    def test_disguised_flat_zip_is_rejected_before_extraction_or_mutation(self):
        original=self.flat_package()
        with zipfile.ZipFile(original) as archive:
            valid={name:archive.read(name) for name in archive.namelist()}
        installed=self.config/'plugins/Velvetfin_1.3.0.0';installed.mkdir(parents=True)
        (installed/'original.dll').write_bytes(b'prior-install')
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        settings.parent.mkdir();settings.write_bytes(b'prior-settings')
        for label,prefix in [('dot','./'),('parent','nested/../'),('backslash','.\\'),('absolute','/')]:
            with self.subTest(label=label):
                archive=self.discovery/(label+'.zip')
                with zipfile.ZipFile(archive,'w') as out:
                    for name,contents in valid.items():out.writestr(prefix+name,contents)
                    out.writestr(prefix+'unexpected.txt',b'extra')
                result=self.run_installer(archive)
                self.assertNotEqual(result.returncode,0,result.stdout)
                self.assertIn('flat Velvetfin package',result.stdout)
                self.assertEqual((installed/'original.dll').read_bytes(),b'prior-install')
                self.assertEqual(settings.read_bytes(),b'prior-settings')
                self.assertFalse((self.root/'restarts').exists())
        # ZipInfo truncates member names at NUL: preserve the same ZIP field
        # length while disguising meta.json's real central and local names.
        archive=self.discovery/'nul.zip'
        with zipfile.ZipFile(archive,'w') as out:
            for name,contents in valid.items():
                out.writestr('meta.jsonXz' if name=='meta.json' else name,contents)
        raw=archive.read_bytes();self.assertEqual(raw.count(b'meta.jsonXz'),2)
        archive.write_bytes(raw.replace(b'meta.jsonXz',b'meta.json\x00z'))
        result=self.run_installer(archive)
        self.assertNotEqual(result.returncode,0,result.stdout)
        self.assertEqual((installed/'original.dll').read_bytes(),b'prior-install')
        self.assertEqual(settings.read_bytes(),b'prior-settings')
        self.assertFalse((self.root/'restarts').exists())
    def test_legacy_nested_archive_installs_with_settings(self):
        archive=write_legacy_nested_zip(self.root/'legacy-nested.zip')
        self.assertEqual(hashlib.sha256(archive.read_bytes()).hexdigest(),LEGACY_ZIP_SHA256)
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        settings.parent.mkdir(parents=True);settings.write_bytes(b'prior-settings')
        result=self.run_installer(archive)
        self.assertEqual(result.returncode,0,result.stdout)
        with zipfile.ZipFile(archive) as zipped:
            expected=zipped.read(LEGACY_DLL_MEMBER)
        installed=self.config/'plugins'/LEGACY_DLL_MEMBER
        self.assertEqual(installed.read_bytes(),expected);self.assertEqual(settings.read_bytes(),b'prior-settings')
    def test_flat_downgrade_is_refused_and_failed_rename_rolls_back(self):
        same=self.config/'plugins/Velvetfin_1.3.0.1';same.mkdir(parents=True);(same/'original').write_text('intact')
        result=self.run_installer(self.flat_package('1.3.0.0'));self.assertNotEqual(result.returncode,0);self.assertIn('zip is older',result.stdout)
        self.env['MQ_TEST_FAIL_RENAME']='1'
        result=self.run_installer(self.flat_package('1.3.0.1'));self.assertNotEqual(result.returncode,0)
        self.assertEqual((same/'original').read_text(),'intact');self.assertFalse((self.root/'restarts').exists())
    def test_discovery_uses_version_not_directory_and_ignores_verification(self):
        newest=self.package('a/Velvetfin-1.2.0.18.zip')
        self.package('z/Velvetfin-1.2.0.13.zip')
        self.package('Velvetfin-9999.0.0.0-verification.zip',False)
        self.package('Velvetfin-source-9999.zip',False)
        result=self.run_installer();self.assertEqual(result.returncode,0,result.stdout)
        self.assertIn('Using '+newest.as_posix(),result.stdout)
    def test_discovery_survives_unreadable_directories_after_finding_a_match(self):
        self.package();self.env['MQ_TEST_FIND_STATUS']='1'
        result=self.run_installer();self.assertEqual(result.returncode,0,result.stdout)
    def test_copy_failure_preserves_existing_install_and_does_not_restart(self):
        archive=self.package();same=self.config/'plugins/Velvetfin_1.2.0.13';same.mkdir(parents=True)
        (same/'original').write_text('intact');self.env['MQ_TEST_FAIL_COPY']='1'
        result=self.run_installer(archive);self.assertNotEqual(result.returncode,0)
        self.assertEqual((same/'original').read_text(),'intact');self.assertFalse((self.root/'restarts').exists())
        self.assertFalse(list(same.parent.glob('.*.new.*')))
    def test_failed_final_rename_restores_previous_install(self):
        archive=self.package();same=self.config/'plugins/Velvetfin_1.2.0.13';same.mkdir(parents=True)
        (same/'original').write_text('intact');self.env['MQ_TEST_FAIL_RENAME']='1'
        result=self.run_installer(archive);self.assertNotEqual(result.returncode,0)
        self.assertEqual((same/'original').read_text(),'intact');self.assertFalse((self.root/'restarts').exists())
    def test_new_plugins_directory_gets_configuration_owner(self):
        result=self.run_installer(self.package());self.assertEqual(result.returncode,0,result.stdout)
        self.assertTrue(any(line.endswith('/config/plugins') for line in (self.root/'ownership').read_text().splitlines()))
    def test_downgrades_stop_without_moving_current_install(self):
        # proves: VF-0321
        protected={
            'plugins/Velvetfin_1.2.0.9/Jellyfin.Plugin.Velvetfin.dll':b'previous DLL',
            'plugins/Velvetfin_1.2.0.100/Jellyfin.Plugin.Velvetfin.dll':b'current DLL',
            'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml':b'saved settings',
            '.velvetfin-staging.A1B2C3D4/plugin.previous/recovery.dll':b'interrupted install',
        }
        for name,content in protected.items():
            path=self.config/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(content)
        for archive in [self.package(),self.flat_package('1.2.0.13')]:
            with self.subTest(archive=archive.name):
                result=self.run_installer(archive)
                self.assertNotEqual(result.returncode,0,result.stdout)
                self.assertIn('1.2.0.100 is installed; this zip is older (1.2.0.13)',result.stdout)
                actual={p.relative_to(self.config).as_posix():p.read_bytes() for p in self.config.rglob('*') if p.is_file()}
                self.assertEqual(actual,protected)
                for effects in (self.mvlog,self.chmodlog,self.root/'ownership',self.root/'restarts'):
                    self.assertFalse(effects.exists(),effects.name)
    def test_update_preserves_existing_velvetfin_settings(self):
        old=self.config/'plugins/Velvetfin_1.2.0.12';old.mkdir(parents=True);(old/'original.dll').write_text('intact')
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml';settings.parent.mkdir();settings.write_text('settings')
        result=self.run_installer(self.package());self.assertEqual(result.returncode,0,result.stdout)
        self.assertTrue(old.exists());self.assertEqual((old/'original.dll').read_text(),'intact');self.assertEqual(settings.read_text(),'settings')
    def test_read_only_config_stops_before_replacement_or_restart(self):
        # proves: VF-0366
        protected={
            'plugins/Velvetfin_1.2.0.12/Jellyfin.Plugin.Velvetfin.dll':b'prior installed plugin',
            'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml':b'saved settings',
            '.velvetfin-staging.A1B2C3D4/recovery.txt':b'prior interrupted install',
        }
        for name,content in protected.items():
            path=self.config/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(content)
        mktemp=self.bin/'mktemp'
        mktemp.write_text('#!/usr/bin/env bash\n'
            'if [[ "$*" == *"/.velvetfin-staging."* ]]; then echo "Read-only file system" >&2; exit 1; fi\n'
            'exec /usr/bin/mktemp "$@"\n',encoding='utf-8',newline='\n')
        mktemp.chmod(0o755)
        result=self.run_installer(self.package())
        self.assertNotEqual(result.returncode,0,result.stdout)
        self.assertIn('Read-only file system',result.stdout)
        self.assertFalse((self.root/'restarts').exists())
        self.assertFalse(self.mvlog.exists())
        self.assertEqual({p.relative_to(self.config).as_posix():p.read_bytes() for p in self.config.rglob('*') if p.is_file()},protected)

    def test_read_only_container_mount_preserves_writable_host_files(self):
        protected = {
            'plugins/Velvetfin_1.2.0.13/Jellyfin.Plugin.Velvetfin.dll': b'installed version',
            'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml': b'saved settings',
        }
        for name, content in protected.items():
            path = self.config / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)

        self.env['MQ_TEST_CONFIG_RW'] = 'false'
        result = self.run_installer(self.package())
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn('Check that /config is mounted read-write', result.stdout)
        for effect in (self.root / 'restarts', self.mvlog, self.chmodlog, self.root / 'ownership'):
            self.assertFalse(effect.exists(), effect.name)
        actual = {p.relative_to(self.config).as_posix(): p.read_bytes() for p in self.config.rglob('*') if p.is_file()}
        self.assertEqual(actual, protected)

    def test_crlf_installer_copy_is_rejected(self):
        copy=self.root/'install-velvetfin.sh'
        copy.write_bytes(SCRIPT.read_bytes().replace(b'\n',b'\r\n'))
        with self.assertRaisesRegex(AssertionError,'contains CR'):
            assert_lf(copy)

    def test_install_has_one_versioned_folder_and_0755_stage_outside_plugins(self):
        # proves: VF-0020
        result=self.run_installer(self.package());self.assertEqual(result.returncode,0,result.stdout)
        folders=sorted(p.name for p in (self.config/'plugins').glob('Velvetfin_*') if p.is_dir())
        self.assertEqual(folders,['Velvetfin_1.2.0.13'])
        chmod=self.chmodlog.read_text().splitlines()
        self.assertTrue(any(line.startswith('755 ') and '/.velvetfin-staging.' in line and line.endswith('/plugin.new') for line in chmod),chmod)
        installed=self.config/'plugins/Velvetfin_1.2.0.13'
        mode=subprocess.run([BASH,'-c','stat -c %a "$1"','velvetfin-test',installed.as_posix()],capture_output=True,text=True,check=True).stdout.strip()
        self.assertEqual(mode,'755','installed folder mode after staged rename')
        moves=[line.split('\t') for line in self.mvlog.read_text().splitlines()]
        install_move=next((pair for pair in moves if pair[0].endswith('/plugin.new')),None)
        self.assertIsNotNone(install_move,moves)
        self.assertIn('/.velvetfin-staging.',install_move[0])
        self.assertNotIn('/plugins/',install_move[0])
        self.assertTrue(install_move[1].endswith('/plugins/Velvetfin_1.2.0.13'))
        self.assertFalse(list(self.config.glob('.velvetfin-staging.*')))

    def test_failed_move_after_previous_rename_rolls_back_and_preserves_interrupted_stage(self):
        same=self.config/'plugins/Velvetfin_1.2.0.13';same.mkdir(parents=True)
        (same/'original').write_text('intact')
        interrupted=self.config/'.velvetfin-staging.ABCDEFGH/plugin.previous';interrupted.mkdir(parents=True)
        (interrupted/'recoverable.dll').write_text('keep')
        self.env['MQ_TEST_FAIL_RENAME']='1'
        result=self.run_installer(self.package())
        self.assertNotEqual(result.returncode,0,result.stdout)
        self.assertEqual((same/'original').read_text(),'intact')
        self.assertEqual((interrupted/'recoverable.dll').read_text(),'keep')
        self.assertIn('Found staging from an interrupted Velvetfin install',result.stdout)
        self.assertFalse((self.root/'restarts').exists())

    def test_current_installer_updates_legacy_nested_and_preserves_settings(self):
        baseline=write_legacy_nested_zip(self.root/'legacy-nested.zip')
        self.assertEqual(hashlib.sha256(baseline.read_bytes()).hexdigest(),LEGACY_ZIP_SHA256)
        old=self.config/'plugins'/LEGACY_FOLDER;old.mkdir(parents=True)
        with zipfile.ZipFile(baseline) as archive:
            old_dll=archive.read(LEGACY_DLL_MEMBER)
        (old/'Jellyfin.Plugin.Velvetfin.dll').write_bytes(old_dll)
        settings=self.config/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml';settings.parent.mkdir();settings.write_text('saved settings')
        result=self.run_installer(self.package('Velvetfin-1.2.0.26.zip'))
        self.assertEqual(result.returncode,0,result.stdout)
        self.assertEqual((old/'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),old_dll)
        self.assertEqual(settings.read_text(),'saved settings')
        self.assertEqual((self.config/'plugins/Velvetfin_1.2.0.26/Jellyfin.Plugin.Velvetfin.dll').read_bytes(),b'installer-test')
        self.assertTrue(any('/.velvetfin-staging.' in line for line in self.mvlog.read_text().splitlines()))

if __name__=='__main__':
    assert_lf(SCRIPT)
    syntax=subprocess.run([BASH,'-n',SCRIPT.as_posix()],cwd=ROOT)
    if syntax.returncode:sys.exit(syntax.returncode)
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Installer))
    files=[SCRIPT,Path(__file__),ROOT/'tools/test_result_receipt.py']
    (OUT/'installer-verification.json').write_text(json.dumps({'passed':result.wasSuccessful(),'tests':result.records,'hashes':{p.relative_to(ROOT).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in files}},indent=2)+'\n',encoding='utf-8')
    sys.exit(0 if result.wasSuccessful() else 1)
