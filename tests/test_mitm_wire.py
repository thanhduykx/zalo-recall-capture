"""Synthetic-only tests. No OS trust changes or Zalo account connection."""
import asyncio
import base64
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zlib
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mitm_wire import MAX_BYTES, decode_envelope, decode_frame, inflate_limited, project_messages
from mitm_addon import ZaloObserver, in_scope
from mitm_ca import prepare


class ProjectCaTests(unittest.TestCase):
    def test_fresh_installations_get_distinct_ca_and_existing_installation_reuses_its_ca(self):
        with tempfile.TemporaryDirectory(prefix='zcap ca test ') as directory:
            first = prepare(Path(directory) / 'machine-one')
            repeated = prepare(Path(directory) / 'machine-one')
            second = prepare(Path(directory) / 'machine-two')
            self.assertEqual(first['thumbprint'], repeated['thumbprint'])
            self.assertNotEqual(first['thumbprint'], second['thumbprint'])
            self.assertFalse(first['trustStoreModified'])
            self.assertNotIn('PRIVATE KEY', Path(first['certificate']).read_text())


class MitmWireTests(unittest.TestCase):
    def test_missing_send_time_is_not_replaced_with_observation_time(self):
        message={'msgId':'123','uidFrom':'7','idTo':'0','msgType':'webchat','content':'fixture'}
        self.assertIsNone(project_messages({'data':{'msgs':[message]}})[0]['data']['ts'])
        message['ts']='1796399200'
        self.assertEqual(project_messages({'data':{'msgs':[message]}})[0]['data']['ts'],1796399200000)

    def test_media_only_photo_is_exported_without_including_arbitrary_fields(self):
        records=project_messages({'data':{'msgs':[{'msgId':'123','uidFrom':'7','idTo':'0','msgType':'chat.photo','content':{'oriUrl':'https://photo.zdn.vn/fixture.jxl','authToken':'secret-fixture'}}]}})
        self.assertEqual(records[0]['data']['content'],'')
        self.assertEqual(records[0]['data']['media']['oriUrl'],'https://photo.zdn.vn/fixture.jxl')
        self.assertNotIn('secret-fixture',json.dumps(records))

    @classmethod
    def setUpClass(cls):
        cls.vectors = json.loads((Path(__file__).parent / 'fixtures/mitm-wire.json').read_text('utf-8'))
        cls.key = base64.b64decode(cls.vectors['key'])

    def test_independent_node_crypto_vectors_and_plain_envelopes(self):
        for mode in (2, 3):
            self.assertEqual(decode_envelope(self.vectors['mode' + str(mode)], self.key), self.vectors['expected'])
        for content in (self.vectors['expected'], json.dumps(self.vectors['expected'])):
            self.assertEqual(decode_envelope({'encrypt': 0, 'data': content}, None), self.vectors['expected'])

    def test_authenticated_cipher_rejects_wrong_key_and_tampering(self):
        with self.assertRaises(Exception):
            decode_envelope(self.vectors['mode3'], b'\0' * 16)
        raw = bytearray(base64.b64decode(self.vectors['mode3']['data']))
        raw[-1] ^= 1
        with self.assertRaises(Exception):
            decode_envelope({'encrypt': 3, 'data': base64.b64encode(raw).decode()}, self.key)

    def test_compression_size_and_corruption_are_bounded(self):
        with self.assertRaises(ValueError):
            inflate_limited(zlib.compress(b'A' * (MAX_BYTES + 1)))
        with self.assertRaises(Exception):
            inflate_limited(b'\x1f\x8btruncated')
        with self.assertRaises(ValueError):
            decode_frame(b'bad')

    def test_handshake_key_stays_out_of_records_and_repr(self):
        wire = b'\1\1\0\1' + json.dumps({'key': self.vectors['key']}).encode()
        decoded = decode_frame(wire)
        self.assertEqual(bytes(decoded.session_key), self.key)
        self.assertIsNone(decoded.payload)
        self.assertNotIn(self.vectors['key'], repr(decoded))

    def test_projection_preserves_large_ids_and_omits_credentials(self):
        record = dict(self.vectors['expected']['data']['msgs'][0])
        record.update({'msgId': 9007199254740995, 'cookie': 'fixture-secret', 'key': 'fixture-key', 'authToken': 'fixture-auth'})
        result = project_messages({'cookie': 'fixture-cookie', 'data': {'msgs': [record]}})
        self.assertEqual(result[0]['data']['msgId'], '9007199254740995')
        self.assertNotIn('fixture-secret', json.dumps(result))
        self.assertNotIn('fixture-key', json.dumps(result))
        self.assertNotIn('fixture-auth', json.dumps(result))

    def test_recall_uses_original_global_message_id(self):
        result = project_messages({'data': {'groupMsgs': [{'uidFrom': '12', 'idTo': '34', 'msgId': 'undo-event', 'content': {'deleteMsg': 1, 'globalMsgId': 9007199254740995}}]}})
        self.assertEqual(result[0]['kind'], 'recall')
        self.assertEqual(result[0]['data']['msgIds'], ['9007199254740995'])
        self.assertEqual(result[0]['data']['conversationId'], '34')

    def test_scope_does_not_match_lookalike_domains(self):
        self.assertTrue(in_scope('ws1.chat.zalo.me'))
        for host in ('zalo.me.evil.example', 'evilzalo.me', 'example.com'):
            self.assertFalse(in_scope(host))


class ObserverTests(unittest.IsolatedAsyncioTestCase):
    async def test_observer_exports_message_not_handshake_key_and_wipes_key_on_close(self):
        vectors = json.loads((Path(__file__).parent / 'fixtures/mitm-wire.json').read_text('utf-8'))
        observer = ZaloObserver()
        flow = SimpleNamespace(id='fixture-flow', request=SimpleNamespace(host='ws.chat.zalo.me'), websocket=SimpleNamespace(messages=[]))
        handshake = b'\1\1\0\1' + json.dumps({'key': vectors['key']}).encode()
        flow.websocket.messages.append(SimpleNamespace(from_client=False, content=handshake))
        await observer.websocket_message(flow)
        key_reference = observer.keys[flow.id]
        flow.websocket.messages.append(SimpleNamespace(from_client=False, content=b'\1\xf5\1\0' + json.dumps(vectors['mode3']).encode()))
        await observer.websocket_message(flow)
        exported = []
        while not observer.queue.empty():
            exported.append(observer.queue.get_nowait())
        self.assertTrue(any(record['kind'] == 'msg' for record in exported))
        self.assertNotIn(vectors['key'], json.dumps(exported))
        self.assertEqual(len(flow.websocket.messages), 1)
        observer.websocket_end(flow)
        self.assertEqual(bytes(key_reference), b'\0' * len(key_reference))
        self.assertFalse(observer.keys)


if __name__ == '__main__':
    unittest.main()
