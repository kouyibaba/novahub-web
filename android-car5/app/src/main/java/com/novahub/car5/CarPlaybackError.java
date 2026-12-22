package com.novahub.car5;

import androidx.media3.common.ParserException;
import androidx.media3.common.PlaybackException;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.mediacodec.MediaCodecRenderer.DecoderInitializationException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertPathValidatorException;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;

/** 只返回预定义的安全说明，不展示异常原文中的地址、签名或请求头。 */
final class CarPlaybackError {
    final String message;
    final boolean decoderFailure;
    final int httpCode;

    private CarPlaybackError(String message, boolean decoderFailure, int httpCode) {
        this.message = message;
        this.decoderFailure = decoderFailure;
        this.httpCode = httpCode;
    }

    private static CarPlaybackError failure(String message) {
        return new CarPlaybackError(message, false, 0);
    }

    static CarPlaybackError http(int code) {
        String reason = code == 403 ? "访问被拒绝，请换线路或重新解析"
                : code == 404 ? "资源不存在或地址已过期"
                : code >= 500 && code < 600 ? "片源服务异常，请稍后重试" : "请求失败";
        return new CarPlaybackError("HTTP " + code + " · " + reason, false, code);
    }

    /** 优先识别上游和解析错误，只有明确的解码失败才允许自动重试。 */
    static CarPlaybackError classify(Throwable error) {
        int code = error instanceof PlaybackException ? ((PlaybackException) error).errorCode : 0;
        boolean decoderInit = false;
        boolean parsing = false;
        boolean network = false;
        Throwable cause = error;
        for (int i = 0; cause != null && i < 32; i++, cause = cause.getCause()) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                return http(((HttpDataSource.InvalidResponseCodeException) cause).responseCode);
            }
            if (cause instanceof SSLHandshakeException || cause instanceof CertPathValidatorException
                    || cause instanceof SSLException) return failure("TLS 握手或证书校验失败，请检查系统时间或更换线路");
            if (cause instanceof SocketTimeoutException) return failure("连接或读取超时，请检查网络后重试");
            if (cause instanceof UnknownHostException) return failure("域名解析失败，请检查网络");
            if (cause instanceof ConnectException) return failure("无法连接片源服务器");
            if (cause instanceof HttpDataSource.InvalidContentTypeException) return failure("接口返回的内容不是可播放的视频流");
            if (cause instanceof ParserException) parsing = true;
            if (cause instanceof HttpDataSource.HttpDataSourceException) network = true;
            if (cause instanceof DecoderInitializationException) decoderInit = true;
        }
        switch (code) {
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
            case PlaybackException.ERROR_CODE_TIMEOUT:
                return failure("连接或读取超时，请检查网络后重试");
            case PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED:
            case PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED:
                return failure("播放清单解析失败，接口可能返回了网页");
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED:
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED:
                return failure("视频容器解析失败，接口可能返回了网页");
            case PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS:
                return failure("片源返回了异常的 HTTP 状态");
            default:
                break;
        }
        if (parsing) return failure("清单或视频容器解析失败，请换线路");
        if (network) return failure("视频流读取失败，请检查网络");
        if (decoderInit || code == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED) {
            return new CarPlaybackError("解码器初始化失败", true, 0);
        }
        if (code == PlaybackException.ERROR_CODE_DECODING_FAILED) {
            return new CarPlaybackError("视频或音频解码失败", true, 0);
        }
        if (code == PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED) return failure("系统解码器查询失败");
        if (code == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED
                || code == PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES) {
            return failure("编码格式不受支持或超出设备能力，请降低画质或尝试软解");
        }
        return failure(code == 0 ? "无法读取播放地址，请检查网络或换线路" : "播放失败，错误码 " + code);
    }
}
