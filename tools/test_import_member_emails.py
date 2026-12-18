import unittest
import json
import base64
from import_member_emails import parse_message, encrypt, FIELDS

def message():
    values = ['TEST', 'MEMBER', 'Example Grand Lodge', '[test@example.org](mailto:test@example.org)',
              '+301234567890', 'ATHENS', 'GREECE', 'ATHENIAN SHAMROCK LODGE', '19/12/2026',
              '', '', '', '', 'Yes', 'Example title', 'Example body', '2025']
    import csv, io
    output = io.StringIO()
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    writer.writerow([label for _, label in FIELDS])
    writer.writerow(values)
    return {'id': 'synthetic-message', 'subject': 'Member details: TEST MEMBER',
            'body': 'Member details for the Grand Secretary register: TEST MEMBER\n\n' +
                    '\n'.join(label + ': ' + value for (_, label), value in zip(FIELDS, values) if value) +
                    '\n\nFor Import members (copy the two lines below):\n' + output.getvalue()}

class ImportTest(unittest.TestCase):
    def test_csv_and_markdown(self):
        value = parse_message(message())
        self.assertEqual(value['email'], 'test@example.org')
        self.assertEqual(value['initiationDate'], '2026-12-19')
        self.assertEqual(value['grandMaster'], 'yes')
        self.assertEqual(len(value['emailSourceId']), 64)

    def test_wrapped_csv_and_body(self):
        item = message()
        item['body'] = item['body'].replace('"Country of residence"', '"Country of\nresidence"').replace('Example body', 'Example\nbody')
        # Header is line-wrapped inside a quoted field; labelled Country omitted here.
        self.assertEqual(parse_message(item)['grandMasterBody'], 'Example body')

    def test_bad_date(self):
        item = message(); item['body'] = item['body'].replace('19/12/2026', '31/02/2026')
        with self.assertRaises(ValueError): parse_message(item)

    def test_name_mismatch(self):
        item = message(); item['subject'] = 'Member details: SOMEONE ELSE'
        with self.assertRaises(ValueError): parse_message(item)

    def test_body_csv_disagreement(self):
        item = message(); item['body'] = item['body'].replace('City: ATHENS', 'City: LONDON')
        with self.assertRaises(ValueError): parse_message(item)

    def test_same_message_identity(self):
        self.assertEqual(parse_message(message())['emailSourceId'], parse_message(message())['emailSourceId'])

    def test_encryption_compatible_with_webcrypto(self):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import rsa, padding
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        numbers = key.public_key().public_numbers()
        def encoded(n):
            return base64.urlsafe_b64encode(n.to_bytes((n.bit_length()+7)//8, 'big')).decode().rstrip('=')
        record = parse_message(message())
        packet = json.loads(encrypt(record, {'kid': 'test', 'jwk': {'e': encoded(numbers.e), 'n': encoded(numbers.n)}}))
        raw = key.decrypt(base64.b64decode(packet['key']), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        clear = AESGCM(raw).decrypt(base64.b64decode(packet['iv']), base64.b64decode(packet['data']), None)
        self.assertEqual(json.loads(clear), record)
        self.assertNotIn('test@example.org', json.dumps(packet))

if __name__ == '__main__': unittest.main()
