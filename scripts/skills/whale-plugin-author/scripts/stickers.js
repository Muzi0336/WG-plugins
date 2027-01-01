'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { encodePack, decodePack, MAX_PACKAGE_BYTES } = require('./lib/adapters/stickerPackArchive');
const { parseStrict } = require('./lib/pluginProtocol');

function read(file, limit) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.size > limit) {
    throw new Error('请选择大小合规的普通文件 ' + path.basename(file));
  }
  return fs.readFileSync(file);
}

function build(project) {
  const input = parseStrict(read(project, 3 * 1024 * 1024));
  const { images, ...info } = input;
  const fields = new Set(['id', 'name', 'author', 'version', 'category', 'description', 'license']);
  for (const key of Object.keys(info)) {
    if (!fields.has(key)) throw new Error('项目包含不支持的字段 ' + key);
  }
  if (!Array.isArray(images) || images.length < 1 || images.length > 200) {
    throw new Error('images 必须包含 1 到 200 张图片');
  }
  const root = path.dirname(project);
  let size = 0;
  const rows = images.map(({ file, ...metadata }) => {
    if (typeof file !== 'string' || /[\\/:]/.test(file) || !/\.(png|jpe?g|gif|webp)$/i.test(file)) {
      throw new Error('file 只允许项目同目录下的图片文件名');
    }
    const bytes = read(path.join(root, file), 4 * 1024 * 1024);
    size += bytes.length;
    if (size > 32 * 1024 * 1024) throw new Error('图片总量超过 32 MiB');
    return { bytes, metadata };
  });
  return { data: encodePack(info, rows), selected: rows.length };
}

function stickers(command, file, { dryRun = false, out } = {}) {
  const create = command === 'sticker-pack';
  const { data, selected } = create ? build(file) : { data: read(file, MAX_PACKAGE_BYTES) };
  const { manifest, rows, rebuilt } = decodePack(data);
  const name = manifest.id + '-' + manifest.version + '.zip';
  if (!create && path.basename(file) !== name) throw new Error('文件名应为 ' + name);
  if (rebuilt) throw new Error('包内有缺失、过期或不匹配的向量，请重新生成后再投稿');
  const output = out || path.join(path.dirname(file), name);
  if (path.basename(output) !== name) throw new Error('文件名应为 ' + name);
  if (create && !dryRun) fs.writeFileSync(output, data, { flag: 'wx' });
  return {
    ok: true, format: manifest.format, id: manifest.id, version: manifest.version,
    imageCount: rows.length, duplicates: create ? selected - rows.length : 0,
    ...(dryRun ? {suggestedFile:name} : {file:output}),
    bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'),
    officialReview: false,
  };
}

function initialize(dir) {
  const id = path.basename(dir);
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  fs.mkdirSync(dir);
  const data = {id,name:id,author:'请填写作者名',version:'1.0.0',category:id,
    description:'请说明图片用途',license:'请填写实际来源和授权',images:[]};
  fs.writeFileSync(path.join(dir,'project.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
  const guide = [
    '# '+id, '', '把已获授权的原图放在本目录，按实际画面填写 project.json。每张图片在 images 中添加一项。', '',
    '~~~json', JSON.stringify({file:'example.png',summary:'画面内容',meaning:'传达的含义',
      visibleText:[],tone:[],useWhen:[],avoidWhen:[]},null,2),'~~~', '',
    '填写真实的作者、来源和授权。图片和含义保留在本机，向量由本地工具生成。',
    '先执行 author.js diagnose <项目>，再用 author.js verify <项目> --out '+id+'-1.0.0.zip 生成新包。', '',
  ].join('\n');
  fs.writeFileSync(path.join(dir,'README.md'),guide,{flag:'wx'});
  return {ok:true,kind:'sticker-pack',directory:dir,edit:'project.json',guide:'README.md',
    next:'在项目中放入已授权的图片并填写 images，再运行 author.js verify <项目>'};
}

module.exports = stickers;
module.exports.initialize = initialize;
