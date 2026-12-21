import test from 'node:test';
import assert from 'node:assert/strict';
import { fileKind } from '../../public/js/file-kind.js';

test('an attachment’s kind comes from its extension first, then its declared type', () => {
  assert.deepEqual(fileKind('Payroll Nov.XLSX', 'application/octet-stream'), { kind: 'sheet', label: 'XLSX' });
  assert.deepEqual(fileKind('contract.docx'), { kind: 'doc', label: 'DOCX' });
  assert.deepEqual(fileKind('deck.pptx'), { kind: 'slides', label: 'PPTX' });
  assert.deepEqual(fileKind('files.zip'), { kind: 'archive', label: 'ZIP' });
  assert.deepEqual(fileKind('scan.bmp'), { kind: 'image', label: 'BMP' });
  assert.deepEqual(fileKind('notes.txt'), { kind: 'text', label: 'TXT' });
  assert.deepEqual(fileKind('report.numbers'), { kind: 'sheet', label: 'NUMB' }, 'labels stay short');
  assert.deepEqual(fileKind('attachment-1', 'application/pdf'), { kind: 'pdf', label: '' }, 'no extension: the declared type');
  assert.deepEqual(fileKind('invite', 'text/calendar'), { kind: 'calendar', label: '' });
  assert.deepEqual(fileKind('.hidden', 'image/png'), { kind: 'image', label: '' }, 'a leading dot is not an extension');
  assert.deepEqual(fileKind('data.xyz', 'application/octet-stream'), { kind: 'other', label: 'XYZ' });
  assert.deepEqual(fileKind('weird.name with space'), { kind: 'other', label: '' });
});
