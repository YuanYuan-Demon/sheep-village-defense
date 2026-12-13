// Synthetic CI-only textures and silence. Never copy original artwork into CI output.
import sharp from 'sharp'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { names, writeArtManifest } from './art-manifest.mjs'
const dir='public/art'
if (existsSync(dir)) throw Error('Refusing to overwrite local art')
mkdirSync(dir,{recursive:true})
for (const name of names) {
  const file=join(dir,name)
  if (name.endsWith('.mp3')) {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc=r=44100:cl=mono','-t','0.1',file])
  } else if (name.endsWith('.txt')) writeFileSync(file,'Synthetic test art only\n')
  else {
    const [width,height]=name==='map.webp'?[1140,855]:/^(dahuil|xiaohuil)/.test(name)?[768,288]:
      name==='icon.png'?[512,512]:name==='icon-192.png'?[192,192]:[96,96]
    await sharp({create:{width,height,channels:4,background:'#558844'}}).toFile(file)
  }
}
writeArtManifest(dir)
