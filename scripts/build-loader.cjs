// Compile the authored SVG timeline to a static 8x8 sheet. The site plays
// the frames with compositor transforms, without live SVG path morphing.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const dir = path.join(__dirname, '../assets/loader');
const source = fs.readFileSync(path.join(dir, 'na8.svg'), 'utf8');
const list = key => source.match(new RegExp(key + '="([^"]+)"'))[1].split(';');
const times = list('keyTimes').map(Number);
const curves = list('keySplines').map(s => s.split(' ').map(Number));
const poses = list('values');
const token = /-?(?:\d+\.)?\d+/g;
const points = poses.map(p => p.match(token).map(Number));
if (times.length !== poses.length || curves.length !== poses.length-1 ||
    poses.some(p => p.replace(token,'#') !== poses[0].replace(token,'#'))) {
  throw new Error('Unexpected mark timeline');
}
function ease(u, [x1,y1,x2,y2]) {
  const cubic = (t,a,b) => t * (3*(1-t)*(a*(1-t)+b*t) + t*t);
  let lo=0, hi=1;
  for (let n=0;n<22;n++) {
    const t=(hi+lo)*.5;
    if (cubic(t,x1,x2)<u) lo=t;
    else hi=t;
  }
  return cubic((hi+lo)*.5,y1,y2);
}
const side = 8, cell = 18, width = 76*2*side;
const sheet = Array.from({length:side*side}, (_,i) => {
  const time = i/(side*side);
  const k = times.findIndex(t => t>time)-1;
  const t = ease((time-times[k])/(times[k+1]-times[k]),curves[k]);
  let j=0;
  const d = poses[k].replace(token, () => {
    const a=points[k][j], b=points[k+1][j++];
    return (a+(b-a)*t).toFixed(5);
  });
  const x = (i%side)*cell, y = Math.floor(i/side)*cell;
  return '<path transform="translate('+x+' '+y+')" d="'+d+'"/>';
});
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+width+
  '" viewBox="0 0 144 144" fill="#fff">'+sheet.join('')+'</svg>';
sharp(Buffer.from(svg)).png({palette:true, colours:256, dither:0, compressionLevel:9})
  .toFile(path.join(dir, 'na8-frames.png'))
  .then(info => console.log(info.width,info.height,info.size+' bytes'));
