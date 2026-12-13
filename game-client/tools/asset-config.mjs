// Pinned local-conversion inputs, shared by the converter and launcher.
export const ffdec = {
  version: '26.6.0',
  url: 'https://github.com/jindrapetrik/jpexs-decompiler/releases/download/version26.6.0/ffdec_26.6.0.zip',
  zipSha256: '91ca988d223ba111e0c73b70b2c4929e1d042083cae9c5be13bf605c5f5c2615',
  jarSha256: '3f1b1993a8ab34d4910192931236074d2c69db23e23d69cd16848c851b1995c3',
}
export const sounds = ['build', 'buildUp', 'smallFire', 'wolfComing', 'fail', 'win']
export const sources = {
  'dynamic/m1': '46',
  tower: '133,156,212',
  'dynamic/dahuil': '40,91,112',
  'dynamic/xiaohuil': '29,62,81',
  sheep: '66',
  material: '481',
}
export const archiveInputs = [
  'manifest.json',
  ...Object.keys(sources).map(name => 'gameUI/' + name + '.swf'),
  ...sounds.map(name => 'gameSound/' + name + '.mp3'),
]
