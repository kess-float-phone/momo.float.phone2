import { saveChatImageToIndexedDB } from "./chat-asset-storage";
import { loadChatSessions, syncChatGeneratedImagePromptText, updateChatMessage, type ChatMessage } from "./chat-storage";
import { describeEmptyImageResult, generatedImageFilename, generateImageFromConfiguredApi } from "./image-generation-service";
import { getCharacterBinding, loadBindingConfig } from "./settings-storage";
import { beginMomentPhotoRun } from "./moment-photo-runs";
import { loadMomentPosts, updateMomentPost } from "./moments-storage";
import type { MomentPost } from "./moments-types";

function errorToMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** 群聊有自己選生圖規則時照群聊的；沒選的照原本跟私聊用同一套 */
function chatImageAppId(sessionId: string, characterId?: string): "chat" | "group_chat" {
    const config = loadBindingConfig();
    const hasGroupRule = config.appDefaults?.group_chat?.imageConfigId
        || (characterId && getCharacterBinding(config, characterId).appOverrides.group_chat?.imageConfigId);
    if (!hasGroupRule) return "chat";
    return loadChatSessions().some(session => session.id === sessionId && session.isGroup) ? "group_chat" : "chat";
}

function dispatchChatMessagesUpdated(sessionId: string, message: ChatMessage): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("chat-messages-updated", {
        detail: { sessionId, message },
    }));
}

function dispatchMomentsUpdated(): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("moments-updated"));
}

export function createPendingChatGeneratedImageData(
    mediaData: ChatMessage["mediaData"] | undefined,
    description?: string,
): ChatMessage["mediaData"] {
    const label = (description || mediaData?.label || "").trim();
    return {
        ...mediaData,
        label,
        imageGenerationStatus: "pending",
        imageGenerationError: undefined,
    };
}

export function isPendingChatGeneratedImageMessage(message: Pick<ChatMessage, "mediaType" | "mediaData">): boolean {
    return message.mediaType === "image" && message.mediaData?.imageGenerationStatus === "pending";
}

/** 這次打開 App 正在重新生圖的訊息 */
const regenerating = new Set<string>();
export const isChatImageRegenerating = (messageId: string): boolean => regenerating.has(messageId);

export async function generateAndApplyChatGeneratedImage(
    message: ChatMessage,
    characterId?: string,
    options?: { signal?: AbortSignal; description?: string; useReferenceImage?: boolean },
): Promise<ChatMessage> {
    const previousDescription = message.mediaData?.label?.trim() || "";
    const description = (options?.description ?? previousDescription).trim();
    if (!description) throw new Error("缺少圖片描述，無法重新生成");

    const effectiveUseReference = options?.useReferenceImage !== undefined
        ? options.useReferenceImage
        : (message.mediaData?.useReferenceImage === true);

    if (
        (previousDescription && previousDescription !== description) ||
        (options?.useReferenceImage !== undefined && options.useReferenceImage !== (message.mediaData?.useReferenceImage === true))
    ) {
        syncChatGeneratedImagePromptText(message.id, previousDescription, description, options?.useReferenceImage);
    }

    regenerating.add(message.id);
    // 重試路徑：先落庫為 pending 並廣播，氣泡立刻切到"生成中"態（首次生圖本來就是 pending，無需重寫）。
    // 之後無論成功/失敗都會再寫一次狀態，不會卡在 pending。
    if (message.mediaData?.imageGenerationStatus !== "pending") {
        const marked = updateChatMessage(message.id, {
            mediaData: {
                ...message.mediaData,
                label: description,
                useReferenceImage: effectiveUseReference,
                imageGenerationStatus: "pending",
                imageGenerationError: undefined,
            },
        });
        if (marked) dispatchChatMessagesUpdated(marked.sessionId, marked);
    }

    try {
        const appId = chatImageAppId(message.sessionId, characterId);
        const generated = await generateImageFromConfiguredApi({
            description,
            characterId,
            appId,
            useReferenceImage: effectiveUseReference,
            signal: options?.signal,
        });
        if (!generated) throw new Error(describeEmptyImageResult(characterId, appId));

        const fileName = generatedImageFilename(description, generated.mimeType);
        const previousData = message.mediaData ?? {};
        const nextData: ChatMessage["mediaData"] = {
            ...previousData,
            label: description,
            fileType: "image",
            fileName,
            useReferenceImage: effectiveUseReference,
            imageGenerationMediaRef: generated.mediaRef,
            imageGenerationPrompt: generated.prompt,
            imageGenerationUsedReference: generated.usedReferenceImage,
            imageGenerationStatus: "generated",
            imageGenerationError: undefined,
        };
        regenerating.delete(message.id);
        const updated = updateChatMessage(message.id, {
            content: fileName,
            mediaType: "media_file",
            mediaUrl: generated.dataUrl,
            mediaData: nextData,
        });
        if (!updated) throw new Error("原訊息不存在，無法替換圖片");
        dispatchChatMessagesUpdated(updated.sessionId, updated);
        return updated;
    } catch (error) {
        regenerating.delete(message.id);
        const failed = updateChatMessage(message.id, {
            mediaData: {
                ...message.mediaData,
                label: description,
                useReferenceImage: effectiveUseReference,
                imageGenerationStatus: "failed",
                imageGenerationError: errorToMessage(error),
            },
        });
        if (failed) dispatchChatMessagesUpdated(failed.sessionId, failed);
        throw error;
    }
}

export async function retryChatGeneratedImage(
    message: ChatMessage,
    characterId?: string,
    nextDescription?: string,
    useReferenceImage?: boolean,
): Promise<ChatMessage> {
    return generateAndApplyChatGeneratedImage(message, characterId, {
        description: nextDescription,
        useReferenceImage,
    });
}

export async function retryMomentGeneratedPhoto(
    post: MomentPost,
    nextDescription?: string,
    useReferenceImage?: boolean,
): Promise<MomentPost> {
    const description = (nextDescription ?? post.photoDescription)?.trim();
    if (!description) throw new Error("缺少圖片描述，無法重新生成");

    const effectiveUseReference = useReferenceImage !== undefined
        ? useReferenceImage
        : (post.photoUseReferenceImage === true);

    const stillMine = beginMomentPhotoRun(post.id);
    // 同聊天：重試先置 pending 並廣播，卡片立刻顯示"圖片生成中…"；成功/失敗都會再寫狀態。
    updateMomentPost(post.id, {
        photoDescription: description,
        photoUseReferenceImage: effectiveUseReference,
        photoGenerationStatus: "pending",
        photoGenerationError: undefined,
    });
    dispatchMomentsUpdated();

    try {
        const characterId = post.authorType === "character" ? post.authorId : undefined;
        const generated = await generateImageFromConfiguredApi({
            description,
            characterId,
            appId: "moments",
            useReferenceImage: effectiveUseReference,
        });
        if (!generated) throw new Error(describeEmptyImageResult(characterId, "moments"));

        const assetId = await saveChatImageToIndexedDB(generated.blob);
        if (!stillMine()) return loadMomentPosts().find(item => item.id === post.id) ?? post; // 又重畫了一次：用後面那張
        const updated = updateMomentPost(post.id, {
            photoUrl: `asset://${assetId}`,
            photoDescription: description,
            photoUseReferenceImage: effectiveUseReference,
            photoGenerationStatus: "generated",
            photoGenerationPrompt: generated.prompt,
            photoGenerationError: undefined,
        });
        if (!updated) throw new Error("原朋友圈不存在，無法替換圖片");
        dispatchMomentsUpdated();
        return updated;
    } catch (error) {
        if (!stillMine()) throw error;
        updateMomentPost(post.id, {
            photoDescription: description,
            photoUseReferenceImage: effectiveUseReference,
            photoGenerationStatus: "failed",
            photoGenerationError: errorToMessage(error),
        });
        dispatchMomentsUpdated();
        throw error;
    }
}
