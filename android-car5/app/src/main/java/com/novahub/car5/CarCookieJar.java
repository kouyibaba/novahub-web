package com.novahub.car5;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;

/** 网页解析、预检和播放共用的内存会话，最多保留最近使用的 200 条记录。 */
final class CarCookieJar implements CookieJar {
    private static final int LIMIT = 200;
    private final LinkedHashMap<String, Cookie> entries = new LinkedHashMap<>(32, 0.75f, true);

    @Override
    public synchronized void saveFromResponse(HttpUrl url, List<Cookie> cookies) {
        long now = System.currentTimeMillis();
        for (Cookie cookie : cookies) {
            String key = cookie.domain() + "\n" + cookie.path() + "\n" + cookie.name();
            entries.remove(key);
            if (cookie.expiresAt() <= now || key.length() + cookie.value().length() > 4096) continue;
            entries.put(key, cookie);
            if (entries.size() > LIMIT) entries.remove(entries.keySet().iterator().next());
        }
    }

    /** 由 OkHttp 校验域、路径及安全连接，遍历完成后再更新访问顺序。 */
    @Override
    public synchronized List<Cookie> loadForRequest(HttpUrl url) {
        long now = System.currentTimeMillis();
        List<String> keys = new ArrayList<>();
        Iterator<Map.Entry<String, Cookie>> it = entries.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Cookie> entry = it.next();
            Cookie cookie = entry.getValue();
            if (cookie.expiresAt() <= now) it.remove();
            else if (cookie.matches(url)) keys.add(entry.getKey());
        }
        List<Cookie> result = new ArrayList<>(keys.size());
        for (String key : keys) result.add(entries.get(key));
        Collections.sort(result, (a, b) -> b.path().length() - a.path().length());
        return result;
    }
}
