import type { ComponentPropsWithoutRef } from "react";

/** 只替換這次顯示的圖片，保留曲目本身的封面網址。 */
export function CoverImage({ src, alt = "", ...rest }: ComponentPropsWithoutRef<"img">) {
    const sky = "/dusk-sky.webp";
    return (
        <img {...rest} alt={alt} src={src || sky}
            onError={({ currentTarget }) => {
                if (currentTarget.getAttribute("src") !== sky) currentTarget.src = sky;
            }} />
    );
}
