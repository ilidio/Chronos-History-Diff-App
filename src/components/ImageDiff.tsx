'use client';

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i;

export const isImagePath = (path: string) => IMAGE_EXTENSIONS.test(path);

/** Side by side view of two image versions, given as data URLs ('' when a side has no file). */
export default function ImageDiff({ original, modified }: { original: string; modified: string }) {
    return (
        <div className="flex-1 min-h-0 grid grid-cols-2 gap-4">
            {[['Original', original], ['Modified', modified]].map(([label, src]) => (
                <figure key={label} className="flex flex-col min-h-0 border rounded-md bg-background">
                    <figcaption className="px-3 py-1 border-b text-[10px] font-bold uppercase text-muted-foreground">{label}</figcaption>
                    <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-4">
                        {src
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={src} alt={label} className="max-w-full max-h-full object-contain" />
                            : <span className="text-xs italic text-muted-foreground">No image in this version</span>}
                    </div>
                </figure>
            ))}
        </div>
    );
}
