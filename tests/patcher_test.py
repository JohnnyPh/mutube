import os
import plistlib
import struct
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import patcher


def macho(platform=3, cryptid=0, cpu=0x0100000C):
    commands = struct.pack('<6I', 0x32, 24, platform, 0, 0, 0)
    commands += struct.pack('<6I', 0x2C, 24, 0, 0, cryptid, 0)
    return struct.pack('<8I', 0xFEEDFACF, cpu, 0, 2, 2, len(commands), 0, 0) + commands


class SafetyTests(unittest.TestCase):
    def test_allocator_failure_does_not_advance(self):
        allocator = patcher.Allocator(3, 12)
        self.assertEqual(allocator.alloc(4, 4), 4)
        with self.assertRaisesRegex(ValueError, 'out of space'):
            allocator.alloc(5, 4)
        self.assertEqual(allocator.cursor, 8)
        self.assertEqual(allocator.alloc(4, 4), 8)

    def test_branch_encoding_range_alignment_and_opcode(self):
        self.assertEqual(patcher.encode_b(0x1000, 0x1010), 0x14000004)
        self.assertEqual(patcher.encode_b(0x1010, 0x1000), 0x17FFFFFC)
        with self.assertRaises(ValueError):
            patcher.encode_b(0, 1 << 27)
        with self.assertRaises(ValueError):
            patcher.encode_b(0, 3)

    def test_plaintext_tvos_arm64_required(self):
        self.assertEqual(patcher.macho_identity(macho())['cryptids'], [0])
        for data in (macho(cryptid=1), macho(platform=2), macho(platform=8),
                     macho(cpu=0x01000007), macho()[:-1], b'\xca\xfe\xba\xbe'):
            with self.subTest(data=data[:20]), self.assertRaises(ValueError):
                patcher.macho_identity(data)

    def test_malformed_load_command_rejected(self):
        for offset, value in ((36, 0), (36, 0xFFFFFFFF), (20, 5000), (16, 3),
                              (52, 99), (36, 20), (12, 6)):
            data = bytearray(macho())
            struct.pack_into('<I', data, offset, value)
            with self.subTest(offset=offset, value=value), self.assertRaises(ValueError):
                patcher.macho_identity(data)

    def test_report_cannot_overwrite_input_or_output_through_alias(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'input.ipa'
            source.write_bytes(b'original')
            output = Path(directory) / 'output.ipa'
            link = Path(directory) / 'alias'
            link.hardlink_to(source)
            for report in (source, output, link):
                with self.subTest(report=report), self.assertRaises(ValueError):
                    patcher.validate_paths(source, output, report)
            link.unlink()
            link.symlink_to(source)
            with self.assertRaises(ValueError):
                patcher.validate_paths(source, output, link)
            self.assertEqual(source.read_bytes(), b'original')

    def test_metadata_adds_only_target_and_preserves_requirements(self):
        original = {'CFBundleIdentifier': 'com.google.ios.youtube',
                    'CFBundleDisplayName': 'YouTube', 'UIDeviceFamily': [3],
                    'UISupportedDevices': ['AppleTV6,2', 'AppleTV11,1'],
                    'MinimumOSVersion': '13.0', 'UIRequiredDeviceCapabilities': ['arm64']}
        branding = {'display_name': 'Youtube', 'bundle_identifier': 'com.johnnyph.youtube.mutube',
                    'target_device': 'AppleTV18,1'}
        result = plistlib.loads(patcher.apply_branding(plistlib.dumps(original), branding))
        self.assertEqual(result['UISupportedDevices'], ['AppleTV6,2', 'AppleTV11,1', 'AppleTV18,1'])
        for key in ('UIDeviceFamily', 'MinimumOSVersion', 'UIRequiredDeviceCapabilities'):
            self.assertEqual(result[key], original[key])
        self.assertEqual(result['CFBundleDisplayName'], 'Youtube')


@unittest.skipUnless(os.environ.get('MUTUBE_BASE_IPA') and os.environ.get('MUTUBE_OUTPUT_IPA'),
                     'set input/output IPA paths to audit a real build')
class BuiltIPATests(unittest.TestCase):
    def test_only_reviewed_native_sites_metadata_and_payload_change(self):
        import lief
        base = Path(os.environ['MUTUBE_BASE_IPA'])
        output = Path(os.environ['MUTUBE_OUTPUT_IPA'])
        experimental = os.environ.get('MUTUBE_EXPERIMENTAL') == '1'
        colors = os.environ.get('MUTUBE_SDR_COLOR_TAGS') == '1'
        binary_name = 'Payload/YouTubeUnstable.app/YouTubeUnstable'
        plist_name = 'Payload/YouTubeUnstable.app/Info.plist'
        with zipfile.ZipFile(base) as before, zipfile.ZipFile(output) as after:
            self.assertEqual(before.namelist(), after.namelist())
            self.assertIsNone(after.testzip())
            for name in before.namelist():
                if name not in (binary_name, plist_name):
                    self.assertEqual(before.read(name), after.read(name), name)
            old_info = plistlib.loads(before.read(plist_name))
            new_info = plistlib.loads(after.read(plist_name))
            allowed_keys = {'CFBundleDisplayName', 'CFBundleSpokenName',
                            'CFBundleIdentifier', 'UISupportedDevices'}
            self.assertEqual({k: v for k, v in old_info.items() if k not in allowed_keys},
                             {k: v for k, v in new_info.items() if k not in allowed_keys})
            self.assertIn('AppleTV18,1', new_info['UISupportedDevices'])
            old_raw = before.read(binary_name)
            new_raw = after.read(binary_name)
            self.assertEqual(patcher.macho_identity(new_raw)['cryptids'], [0])
            old = lief.MachO.parse(list(old_raw)).at(0)
            new = lief.MachO.parse(list(new_raw)).at(0)
            info = patcher.parse_macho_info(old_raw)
            allowed_addresses = set()
            for hook in patcher.PATCHES + patcher.COBALT_HOOKS:
                address, _, _, _ = patcher.resolve_patch_site(old_raw, info, hook['entry_va'])
                allowed_addresses.add(address)
            selected = list(patcher.COBALT_HDR_PATCHES)
            if experimental:
                selected += patcher.COBALT_PLAYBACK_PATCHES + patcher.COBALT_THREAD_PRIORITY_PATCHES
                allowed_addresses.update(item['va'] for item in patcher.COBALT_LATE_FRAME_TRAMPOLINES)
            if colors:
                selected += patcher.COBALT_COLOR_TAG_PATCHES
            allowed_addresses.update(item['va'] for item in selected)
            for section in old.sections:
                other = next(item for item in new.sections
                             if item.name == section.name and item.virtual_address == section.virtual_address)
                expected = bytearray(section.content)
                actual = bytes(other.content)
                if section.name == '__text':
                    for address in allowed_addresses:
                        offset = address - section.virtual_address
                        expected[offset:offset + 4] = actual[offset:offset + 4]
                self.assertEqual(bytes(expected), actual, section.name)
            payload = new.get_segment('__MUTUBE')
            self.assertIsNotNone(payload)
            self.assertEqual(payload.init_protection, 1)
            self.assertEqual(payload.max_protection, 1)
            self.assertEqual(bytes(payload.content)[:len(patcher.load_payload())], patcher.load_payload())
            with self.assertRaisesRegex(ValueError, 'already patched'):
                patcher.add_payload_segment(new_raw, b'test')


if __name__ == '__main__':
    unittest.main()
