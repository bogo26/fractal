// Device capabilities that change what the app offers.

declare const __BUILD__: string;
/** When this version was built (UTC). */
export const BUILD = __BUILD__;

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** Touch-first device with a small screen (phones; small tablets). */
export const IS_PHONE = coarse && Math.min(screen.width, screen.height) < 820;

/** Tab-audio capture needs getDisplayMedia, which mobile browsers don't offer. */
export const CAN_SHARE_TAB = !coarse && !!navigator.mediaDevices?.getDisplayMedia;
