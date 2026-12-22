// Generate mobile textures for the same transparent stickers as the desktop
// pole. Do not re-encode already small IP illustrations and game stickers.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const root = path.join(__dirname,'..');
const folder = path.join(root, 'assets/stickers/mobile');
fs.mkdirSync(folder,{recursive:true});
(async () => {
  const sources = ['stickers-data', 'stickers-private'].map(base =>
    fs.readFileSync(path.join(root, 'js', base+'.js'), 'utf8')).join('\n');
  const stickers = new Set(Array.from(sources.matchAll(/\bsticker:\s*['"]assets\/stickers\/([\w-]+\.png)['"]/gi), m => m[1]));
  for (const file of stickers) {
    const src = path.join(root, 'assets/stickers', file);
    const dest = path.join(folder, path.parse(file).name+'.webp');
    const info = await sharp(src)
      .resize({width:768,height:768,fit:'inside',withoutEnlargement:true})
      .webp({quality:93,alphaQuality:100,smartSubsample:true,effort:5}).toFile(dest);
    console.log(file, fs.statSync(src).size, info.size);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
