/** What kind of file an attachment is, for its icon and colour: by the name's extension first, then by the declared type. Pure. */
const BY_EXT = {
  sheet: ['xlsx', 'xls', 'xlsm', 'xlsb', 'csv', 'tsv', 'ods', 'numbers'],
  doc: ['docx', 'doc', 'docm', 'odt', 'rtf', 'pages'],
  slides: ['pptx', 'ppt', 'pptm', 'odp', 'key'],
  pdf: ['pdf'],
  archive: ['zip', 'rar', '7z', 'gz', 'tar', 'tgz', 'bz2', 'xz'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'heic', 'heif', 'ico'],
  text: ['txt', 'log', 'eml', 'html', 'htm', 'xhtml', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'json', 'jsonl', 'xml', 'xsd', 'xsl', 'xslt', 'md', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env', 'sql', 'sh', 'bat', 'cmd', 'ps1', 'py', 'rb', 'php', 'java', 'jsp', 'kt', 'swift', 'go', 'rs', 'c', 'h', 'cpp', 'hpp', 'cs', 'vb', 'gradle', 'diff', 'patch'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'],
  video: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv'],
  calendar: ['ics', 'vcs'],
};
const KIND_OF_EXT = new Map(Object.entries(BY_EXT).flatMap(([kind, list]) => list.map((ext) => [ext, kind])));
const BY_TYPE = [
  [/spreadsheet|ms-excel|text\/csv/, 'sheet'], [/wordprocessing|msword|rtf/, 'doc'], [/presentation|powerpoint/, 'slides'],
  [/\/pdf$/, 'pdf'], [/zip|compressed|x-tar|gzip|rar/, 'archive'], [/^image\//, 'image'], [/^audio\//, 'audio'], [/^video\//, 'video'],
  [/calendar/, 'calendar'], [/^text\/|json|xml/, 'text'],
];

/** { kind, label }: kind is one of the keys above or 'other'; label is the extension in capitals (at most 4 letters), or ''. */
export function fileKind(name = '', type = '') {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const label = /^[a-z0-9]{1,8}$/.test(ext) ? ext.slice(0, 4).toUpperCase() : '';
  const kind = KIND_OF_EXT.get(ext) ?? BY_TYPE.find(([re]) => re.test(type.toLowerCase()))?.[1] ?? 'other';
  return { kind, label };
}

/** The icon name (see `.icon-*` in app.css) for each kind. */
export const FILE_ICONS = { sheet: 'file-sheet', doc: 'file-doc', slides: 'file-slides', pdf: 'file-pdf', archive: 'file-zip', image: 'file-image', text: 'file-text', audio: 'file-audio', video: 'file-video', calendar: 'file-calendar', other: 'file' };
