// lib/stt-service.ts — 語音識別服務（瀏覽器 Web Speech API）

export type STTCallbacks = {
    onInterim: (text: string) => void;
    onFinal: (text: string) => void;
    onError: (error: string) => void;
    onEnd: () => void;         // 沒有識別到任何內容就結束了
    onNoSpeech: () => void;    // 沒檢測到語音（用於自動重試）
};

export type STTSession = {
    start: () => void;
    stop: () => void;
    abort: () => void;
    isSupported: boolean;
};

/**
 * Create an STT session using browser Web Speech API.
 */
export function createSTTSession(
    callbacks: STTCallbacks,
    lang = "zh-CN",
): STTSession {
    const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
        return {
            start: () => callbacks.onError("瀏覽器不支援語音識別"),
            stop: () => {},
            abort: () => {},
            isSupported: false,
        };
    }

    const recognition = new SpeechRecognition();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let aborted = false;
    let finalText = "";
    let hadNoSpeech = false;

    recognition.onresult = (event: any) => {
        if (aborted) return;

        let interim = "";
        finalText = "";
        for (let i = 0; i < event.results.length; i++) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
                finalText += transcript;
            } else {
                interim += transcript;
            }
        }

        callbacks.onInterim(finalText + interim);
    };

    recognition.onerror = (event: any) => {
        if (aborted) return;
        if (event.error === "aborted") return;

        if (event.error === "no-speech") {
            hadNoSpeech = true;
            return;
        }

        const errorMap: Record<string, string> = {
            "audio-capture": "無法訪問麥克風",
            "not-allowed": "麥克風許可權被拒絕",
            "network": "網路錯誤",
        };
        callbacks.onError(errorMap[event.error] || `語音識別錯誤: ${event.error}`);
    };

    recognition.onend = () => {
        if (aborted) return;

        if (finalText.trim()) {
            callbacks.onFinal(finalText.trim());
        } else if (hadNoSpeech) {
            hadNoSpeech = false;
            callbacks.onNoSpeech();
        } else {
            callbacks.onEnd();
        }
    };

    return {
        start: () => {
            aborted = false;
            finalText = "";
            hadNoSpeech = false;
            try {
                recognition.start();
            } catch {
                // Already started — ignore
            }
        },
        stop: () => {
            try {
                recognition.stop();
            } catch {
                // Already stopped — ignore
            }
        },
        abort: () => {
            aborted = true;
            try {
                recognition.abort();
            } catch {
                // Already aborted — ignore
            }
        },
        isSupported: true,
    };
}
