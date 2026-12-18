"""On-demand Gmail connector bridge. Input: JSON array of {id, subject, body, receivedAt}.

No Gmail credentials or register passphrase are required. Uses the existing public
form key to encrypt records; the unlocked register imports the waiting submissions.
Run without --send for validation only. Never commit input or receipt files.
"""
import argparse
import base64
import csv
import datetime as dt
import hashlib
import io
import json
import os
import re
import sys
import urllib.request

FIELDS = [
    ('firstName', 'First name'), ('lastName', 'Last name'),
    ('grandLodge', 'Grand Lodge'), ('email', 'Email'), ('phone', 'Mobile'),
    ('city', 'City'), ('country', 'Country of residence'),
    ('lodge', 'Saint Patrick Lodge'), ('initiationDate', 'Date of initiation'),
    ('lodgeOffice', 'Lodge office'), ('lodgeOfficeDate', 'Date appointed to Lodge office'),
    ('grandLodgeOffice', 'Grand Lodge office of Saint Patrick'),
    ('grandLodgeOfficeDate', 'Date appointed to Grand Lodge office of Saint Patrick'),
    ('grandMaster', 'Top rank (Grand Master) in a masonic body'),
    ('grandMasterTitle', 'Title of the top rank'),
    ('grandMasterBody', 'Masonic body of the top rank'),
    ('grandMasterYear', 'First year of the term')]
DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbw1an7u2EJZgloCydz27-MBJqdmsr1b_CUa_5mVWp76dGXDurkMQUjI6hDY6xSWf7UR/exec'

def clean(value):
    value = re.sub(r'\[([^\]]+)\]\(mailto:[^)]+\)', r'\1', value)
    return re.sub(r'\s+', ' ', value).strip()

def parse_message(message):
    subject = re.fullmatch(r'Member details:\s*(.+)', message['subject'].strip(), re.I)
    if not subject or not message.get('id'):
        raise ValueError('Expected an incoming Member details: message with its Gmail ID')
    text = message['body'].replace('\r\n', '\n')
    if not text.lstrip().startswith('Member details for the Grand Secretary register:'):
        raise ValueError('Missing Grand Secretary register heading')
    block, marker, csv_text = text.partition('For Import members (copy the two lines below):')
    labels = '|'.join(re.escape(label) for _, label in FIELDS)
    pattern = re.compile(r'^(' + labels + r'):\s*([^\n]*(?:\n(?!' + labels + r':)[^\n]+)*)', re.M)
    labelled = {label: clean(value) for label, value in pattern.findall(block)}
    values = {key: labelled.get(label, '') for key, label in FIELDS}
    if marker:
        rows = csv.reader(io.StringIO(csv_text.strip()), strict=True)
        header, row = next(rows), next(rows)
        header = [clean(cell) for cell in header]
        if header != [label for _, label in FIELDS] or len(row) != len(FIELDS):
            raise ValueError('Unexpected CSV columns')
        from_csv = {key: clean(cell) for (key, _), cell in zip(FIELDS, row)}
        for key in values:
            if values[key] and values[key] != from_csv[key]:
                raise ValueError('Body and CSV disagree: ' + key)
        values = from_csv
    name = clean(values['firstName'] + ' ' + values['lastName'])
    if not values['firstName'] or not values['lastName'] or name.casefold() != clean(subject[1]).casefold():
        raise ValueError('Subject and member name disagree')
    values['email'] = re.sub(r'\s+', '', values['email']).removeprefix('mailto:')
    if not re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', values['email']):
        raise ValueError('Missing or invalid member email')
    if not values['lodge']:
        raise ValueError('Missing Saint Patrick Lodge')
    for key in ('initiationDate', 'lodgeOfficeDate', 'grandLodgeOfficeDate'):
        if values[key]:
            fmt = '%Y-%m-%d' if re.fullmatch(r'\d{4}-\d{2}-\d{2}', values[key]) else '%d/%m/%Y'
            values[key] = dt.datetime.strptime(values[key], fmt).date().isoformat()
    answer = values['grandMaster'].lower()
    if answer not in ('yes', 'no', ''):
        raise ValueError('Invalid top-rank answer')
    values['grandMaster'] = answer
    if answer == 'yes' and (not values['grandMasterTitle'] or not values['grandMasterBody'] or not re.fullmatch(r'\d{4}', values['grandMasterYear'])):
        raise ValueError('Missing top-rank details')
    if answer != 'yes':
        for key in ('grandMasterTitle', 'grandMasterBody', 'grandMasterYear'):
            values[key] = ''
    # Hash identifies the source message without exposing its Gmail ID in the queue.
    values['emailSourceId'] = hashlib.sha256(('dskiad@gmail.com:' + message['id']).encode()).hexdigest()
    values['emailReceivedAt'] = message.get('receivedAt', '')
    values['source'] = 'email'
    return values

def request_json(url, body=None):
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
                                     headers={} if body is None else {'Content-Type': 'text/plain;charset=utf-8'})
    with urllib.request.urlopen(request, timeout=40) as response:
        result = json.load(response)
    if not result.get('ok'):
        raise RuntimeError(result.get('error', 'Submission service returned an error'))
    return result

def encrypt(values, form_key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    def integer(value):
        return int.from_bytes(base64.urlsafe_b64decode(value + '=' * (-len(value) % 4)), 'big')
    jwk = form_key['jwk']
    public = rsa.RSAPublicNumbers(integer(jwk['e']), integer(jwk['n'])).public_key()
    key, iv = os.urandom(32), os.urandom(12)
    data = AESGCM(key).encrypt(iv, json.dumps(values).encode(), None)
    wrapped = public.encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    b64 = lambda value: base64.b64encode(value).decode()
    return json.dumps({'v': 1, 'kid': form_key['kid'], 'key': b64(wrapped), 'iv': b64(iv), 'data': b64(data), 'emailSourceId': values['emailSourceId']})

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', help='Private JSON array of messages read through the Gmail connector')
    parser.add_argument('--url', default=DEFAULT_URL)
    parser.add_argument('--send', action='store_true')
    args = parser.parse_args()
    with open(args.input) as stream:
        messages = json.load(stream)
    # Validate the entire batch before making any write.
    records = [parse_message(message) for message in messages]
    if not args.send:
        print(json.dumps({'validated': len(records), 'names': [r['firstName'] + ' ' + r['lastName'] for r in records]}))
        return
    if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', args.url):
        raise ValueError('Expected the register Google Apps Script URL')
    form_key = request_json(args.url + '?action=formkey').get('formKey')
    if not form_key:
        raise RuntimeError('Open and sync the register once to publish its form key')
    pending = request_json(args.url + '?action=submissions')['submissions']
    seen = set()
    for entry in pending:
        try:
            seen.add(json.loads(entry['payload']).get('emailSourceId'))
        except (ValueError, KeyError):
            pass
    for record in records:
        source_id = record['emailSourceId']
        if source_id in seen:
            print(json.dumps({'sourceId': source_id, 'status': 'already queued'}))
            continue
        try:
            result = request_json(args.url, {'action': 'submit', 'payload': encrypt(record, form_key)})
        except Exception:
            # A timeout may happen after a committed write. Never retry automatically.
            print(json.dumps({'sourceId': source_id, 'status': 'unknown; inspect queue before retrying'}))
            raise
        seen.add(source_id)
        print(json.dumps({'sourceId': source_id, 'status': 'queued; awaiting unlocked register sync', 'submissionId': result['id']}))

if __name__ == '__main__':
    main()
