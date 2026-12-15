import { configuration, parseShowinfo, decoderArgs } from '../scripts/frame-extractor.ts';
import { describeIcon, createIconTracker } from '../scripts/vision/icon-detector.ts';
import { viewport, loadBundle, prepareProfile } from '../scripts/frame-analyzer.ts';
const config = configuration({ format: 'jpg', quality: '95' });
decoderArgs('source', 'destination', config);
parseShowinfo('log');
const bounds = { x: 0, y: 0, width: 64, height: 32 };
const rgb = new Uint8Array(64 * 32 * 3);
const icon = describeIcon(rgb,64,32,bounds);
if (icon) createIconTracker([{phase:'setup',frameIndex:0,icon}]);
viewport(rgb,64,32);
prepareProfile(null,loadBundle('dir'));
// @ts-expect-error invalid source filename
decoderArgs(123, 'destination', config);
// @ts-expect-error wrong pixel data
describeIcon('not a pixel buffer',64,32,bounds);
// @ts-expect-error unsupported phase
if (icon) createIconTracker([{phase:'victory',frameIndex:0,icon}]);
// @ts-expect-error invalid manifest directory
loadBundle(42);
