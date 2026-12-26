import type { Design } from '../data/types';
import { ShoeArt } from './ShoeArt';

/** The design's own photo, or the stand-in drawing when it has none. `className` sets the size. */
export function DesignImage({ design, className = '' }: { design: Design; className?: string }) {
  const photo = design.photos?.[0];
  if (photo) return <img src={photo} alt="" className={`${className} rounded-lg object-contain`} />;
  return <ShoeArt style={design.style} color={design.colourHex} accent={design.accentHex} className={className} />;
}
