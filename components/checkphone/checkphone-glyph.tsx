import {
  AtSign, BookOpen, Camera, Clapperboard, Compass, Gamepad2, Heart, Images, Landmark, Mail, MessageCircle,
  MessageSquareText, MessagesSquare, Music4, NotebookPen, Phone, Play, Send, ShoppingBag, Soup, Sparkles, Tv, AudioLines,
  type LucideIcon,
} from "lucide-react";
import type { CheckPhoneAppId } from "@/lib/checkphone-config";

const GLYPHS: Partial<Record<CheckPhoneAppId, LucideIcon>> = {
  phone: Phone, messages: MessageSquareText, browser: Compass, photos: Images, chat: MessageCircle, shopping: ShoppingBag,
  assets: Landmark, notes: NotebookPen, reading: BookOpen, xiaohongshu: Heart, takeout: Soup, weibo: AtSign, douyin: AudioLines,
  email: Mail, music: Music4, reddit: MessagesSquare, youtube: Play, bilibili: Tv, instagram: Camera, telegram: Send,
  steam: Gamepad2, douban: Clapperboard,
};

/** 查手機裡每個 App 的線條圖示，粗細跟設計圖一致 */
export function CheckPhoneGlyph({ appId, size = 26, strokeWidth = 1.2 }: { appId: CheckPhoneAppId; size?: number; strokeWidth?: number }) {
  if (appId === "x") {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round" aria-hidden="true"><path d="M4 4h4.2L20 20h-4.2ZM19.2 4l-6.6 7.4M10.9 13 4.6 20" /></svg>;
  }
  const Glyph = GLYPHS[appId] ?? Sparkles;
  return <Glyph size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}
