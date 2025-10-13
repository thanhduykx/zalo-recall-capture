# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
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

    async def test_ping_active_cmd4_and_javascript_gzip_http_and_rich_wire_projections(self):
        import gzip
        # 1. cmd=4 (PING_ACTIVE) with empty {} must decode cleanly without raising / incrementing decodeErrors
        decoded4 = decode_frame(b'\x01\x04\x00\x01{}')
        self.assertEqual(decoded4.command, 4)
        self.assertIsNone(decoded4.payload)

        # 2. pageMsgs, chat.delete.everyone (-27), chat.vanish (-28), reactions, and controls (groupName)
        payload = {
            'data': {
                'pageMsgs': [{'msgId': '501', 'cliMsgId': '5010', 'uidFrom': '88', 'idTo': '88', 'msgType': 'chat.webcontent', 'dName': 'OA Shop', 'content': {'title': 'Promo'}}],
                'groupMsgs': [
                    {'msgId': '502', 'uidFrom': '10', 'idTo': '99', 'msgType': 'chat.delete.everyone', 'content': {'globalMsgId': '400'}},
                    {'msgId': '503', 'uidFrom': '10', 'idTo': '99', 'msgType': -28, 'content': {'globalMsgId': '401'}},
                ],
                'reactGroups': [{'uidFrom': '12', 'idTo': '99', 'ts': '1796722646496', 'content': json.dumps({'rType': 5, 'rIcon': '/-heart', 'rMsg': [{'gMsgID': 400, 'cMsgID': 4000}]})}],
                'controls': [{'controlId': 'c1', 'content': {'act': 'join', 'data': json.dumps({'groupId': '99', 'groupName': 'Team Dev', 'sourceId': '12'})}}],
            }
        }
        recs = project_messages(payload)
        kinds = [r['kind'] for r in recs]
        self.assertIn('msg', kinds)
        self.assertIn('recall', kinds)
        self.assertIn('reaction', kinds)
        self.assertIn('conversation', kinds)
        self.assertIn('control', kinds)
        recalls = [r['data'] for r in recs if r['kind'] == 'recall']
        self.assertEqual([r['recallReason'] for r in recalls], ['delete_everyone', 'vanish'])
        self.assertEqual([r['msgIds'][0] for r in recalls], ['400', '401'])
        conv = next(r['data'] for r in recs if r['kind'] == 'conversation')
        self.assertEqual(conv['convName'], 'Team Dev')
        react = next(r['data'] for r in recs if r['kind'] == 'reaction')
        self.assertEqual(react['targetMsgId'], '400')
        self.assertEqual(react['rIcon'], '/-heart')

        # 3. HTTP text/javascript + gzip response is parsed by ZaloObserver
        observer = ZaloObserver()
        gz = gzip.compress(json.dumps({'data': {'msgs': [{'msgId': '777', 'uidFrom': '12', 'idTo': '0', 'msgType': 'webchat', 'content': 'from-http-js'}]}}).encode())
        http_flow = SimpleNamespace(
            request=SimpleNamespace(host='tt-convers-wpa.chat.zalo.me', scheme='https'),
            response=SimpleNamespace(raw_content=gz, headers={'content-type': 'text/javascript;charset=utf-8', 'content-encoding': 'gzip'}),
        )
        await observer.response(http_flow)
        self.assertEqual(observer.counts['decodeErrors'], 0)
        exported = []
        while not observer.queue.empty():
            exported.append(observer.queue.get_nowait())
        self.assertTrue(any(r.get('kind') == 'msg' and r['data']['msgId'] == '777' for r in exported))

        # 4. Non-JSON JavaScript CDN assets must NOT increment decodeErrors
        js_flow = SimpleNamespace(
            request=SimpleNamespace(host='res-zalo.zadn.vn', scheme='https'),
            response=SimpleNamespace(raw_content=b'window.zaloBundle = function() { return 1; };', headers={'content-type': 'application/javascript; charset=utf-8'}),
        )
        await observer.response(js_flow)
        self.assertEqual(observer.counts['decodeErrors'], 0)

        # 5. Dict content with empty title falls through to description; MITM_RECALL preserves fromUid/dName/sentAt; control vanish
        extra_recs = project_messages({
            'data': {
                'msgs': [
                    {'msgId': '801', 'uidFrom': '12', 'idTo': '0', 'msgType': 'webchat', 'content': {'title': '', 'description': 'Fallback description'}},
                    {'msgId': '802', 'uidFrom': '12', 'idTo': '0', 'dName': 'Alice', 'ts': '1796722646496', 'msgType': 'chat.undo', 'content': {'globalMsgId': '801'}},
                ],
                'controls': [
                    {'controlId': 'c_v', 'content': {'act': 'vanish', 'data': json.dumps({'groupId': '99', 'cliMsgId': '9001', 'sourceId': '12'})}},
                ],
            }
        })
        msg801 = next(r['data'] for r in extra_recs if r['kind'] == 'msg' and r['data']['msgId'] == '801')
        self.assertEqual(msg801['content'], 'Fallback description')
        rec801 = next(r['data'] for r in extra_recs if r['kind'] == 'recall' and r['data']['msgIds'] == ['801'])
        self.assertEqual(rec801['fromUid'], '12')
        self.assertEqual(rec801['dName'], 'Alice')
        self.assertEqual(rec801['sentAt'], 1796722646496)
        rec_van = next(r['data'] for r in extra_recs if r['kind'] == 'recall' and r['data']['recallReason'] == 'vanish')
        self.assertEqual(rec_van['cliMsgIds'], ['9001'])

        # 6. ID-only sticker -> webpc?eid=..., params.hd -> hdUrl, quote harvesting + summary, chat.webcontent rich card
        discovery_recs = project_messages({
            'data': {
                'msgs': [
                    {'msgId': '901', 'uidFrom': '12', 'idTo': '0', 'msgType': 'chat.sticker', 'content': {'id': 21456, 'catId': 10302, 'type': 7}},
                    {'msgId': '902', 'uidFrom': '12', 'idTo': '0', 'msgType': 'chat.photo', 'content': {'title': '', 'href': 'https://photo.zdn.vn/thumb.jpg', 'params': json.dumps({'hd': 'https://photo.zdn.vn/full-hd.jpg'})}},
                    {'msgId': '903', 'uidFrom': '0', 'idTo': '12', 'msgType': 'webchat', 'content': 'Reply text', 'quote': {'globalMsgId': '850', 'cliMsgId': '8500', 'ownerId': '12', 'fromD': 'Alice', 'msg': 'Pre-startup original', 'ts': 1796743105534, 'cliMsgType': 1}},
                    {'msgId': '904', 'uidFrom': '0', 'idTo': '12', 'msgType': 'chat.webcontent', 'content': {'title': '', 'action': 'zinstant.bankcard', 'params': json.dumps({'title': 'VCB Transfer'})}},
                ],
            }
        })
        st901 = next(r['data'] for r in discovery_recs if r['kind'] == 'msg' and r['data']['msgId'] == '901')
        self.assertEqual(st901['media']['stickerUrl'], 'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=21456&size=130')
        ph902 = next(r['data'] for r in discovery_recs if r['kind'] == 'msg' and r['data']['msgId'] == '902')
        self.assertEqual(ph902['media']['hdUrl'], 'https://photo.zdn.vn/full-hd.jpg')
        q850 = next(r['data'] for r in discovery_recs if r['kind'] == 'msg' and r['data']['msgId'] == '850')
        self.assertTrue(q850['fromQuote'])
        self.assertEqual(q850['content'], 'Pre-startup original')
        self.assertEqual(q850['dName'], 'Alice')
        rep903 = next(r['data'] for r in discovery_recs if r['kind'] == 'msg' and r['data']['msgId'] == '903')
        self.assertEqual(rep903['quote']['msgId'], '850')
        self.assertEqual(rep903['quote']['text'], 'Pre-startup original')
        wc904 = next(r['data'] for r in discovery_recs if r['kind'] == 'msg' and r['data']['msgId'] == '904')
        self.assertIn('[Thẻ ngân hàng]', wc904['content'])
        self.assertIn('VCB Transfer', wc904['content'])

        # 7. Stringified JSON attachment content, nested normal/thumbnail URLs, bool rType guard, JS starting with '{'
        str_recs = project_messages({
            'data': {
                'msgs': [
                    {'msgId': '951', 'uidFrom': '12', 'idTo': '0', 'msgType': 'chat.photo', 'content': json.dumps({'title': 'pic', 'normal': {'url': 'https://photo.zdn.vn/n.jpg'}, 'thumbnail': {'url': 'https://photo.zdn.vn/t.jpg'}})},
                    {'msgId': '952', 'uidFrom': '12', 'idTo': '0', 'msgType': 'webchat', 'content': '{"plain":1}'},
                    {'msgId': '953', 'uidFrom': '12', 'idTo': '0', 'msgType': '-27', 'content': {'globalMsgId': '951'}},
                ],
                'reacts': [
                    {'uidFrom': '12', 'idTo': '0', 'content': json.dumps({'rType': True, 'rIcon': '/-heart', 'rMsg': [{'gMsgID': 951}]})},
                ],
            }
        })
        p951 = next(r['data'] for r in str_recs if r['kind'] == 'msg' and r['data']['msgId'] == '951')
        self.assertEqual(p951['media']['normalUrl'], 'https://photo.zdn.vn/n.jpg')
        self.assertEqual(p951['media']['thumbUrl'], 'https://photo.zdn.vn/t.jpg')
        p952 = next(r['data'] for r in str_recs if r['kind'] == 'msg' and r['data']['msgId'] == '952')
        self.assertEqual(p952['content'], '{"plain":1}')
        r953 = next(r['data'] for r in str_recs if r['kind'] == 'recall')
        self.assertEqual(r953['recallReason'], 'delete_everyone')
        rx = next(r['data'] for r in str_recs if r['kind'] == 'reaction')
        self.assertEqual(rx['rType'], 0)

        js_block_flow = SimpleNamespace(
            request=SimpleNamespace(host='res-zalo.zadn.vn', scheme='https'),
            response=SimpleNamespace(raw_content=b'{ const x = 1; }', headers={'content-type': 'text/javascript; charset=utf-8'}),
        )
        await observer.response(js_block_flow)
        self.assertEqual(observer.counts['decodeErrors'], 0)


if __name__ == '__main__':
    unittest.main()
