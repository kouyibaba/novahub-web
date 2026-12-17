---
title: NovaHub
emoji: ✨
colorFrom: yellow
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# NovaHub · 星隅

3.2.1 版用于影视点播、直播与音乐。网站和 Android WebView 使用同一套本地逻辑。新设备不预填个人记录，用户可以从 JSON 或 HTTPS WebDAV 主动恢复资料。旧版账号、管理和小说服务单独维护。

影视和音乐通过顶部按钮切换。影视底栏中的「电影 TOP10」按需读取[豆瓣电影分类榜](https://movie.douban.com/typerank?type_name=科幻&type=17&interval_id=100:90&action=)，每类取高分区最多 100 部，按评分和评价人数选出 10 部。榜单缓存 3 小时，可手动刷新。网络不可用时标明保存日期。维护时可用 `python -B ops/refresh_movie_charts.py` 更新随包榜单后再同步资源。

安卓仅为豆瓣官方海报路径补充来源信息并校验图片内容。海报缺失时先匹配已有片库，必要时向一个已启用的影视源查询对应公开片名。浏览器端可能受跨域限制。

## 手机网页连接方式

网页仍由 GitHub Pages 静态托管。内置影视片源和豆瓣榜单优先直连，遇到网络错误、超时或服务端 5xx 错误时，默认通过 AllOrigins 公共中转重试一次。有效空片单、用户取消、拒绝访问和限流不会触发中转。中转服务可见目标地址、提交的影视搜索词和影片编号。可在网页「设置 → 片源与搜索偏好」中关闭「直连失败后使用公共中转」。自定义接口、私人订阅、WebDAV、视频流和 App 请求不会通过此服务。

HTTPS 页面会用同一主机的 HTTPS 地址读取公开 HTTP 资源。聚合首页同时最多读取 5 个已启用的片源，慢源未返回时可以继续尝试后面的源，限时内最多尝试 40 个。手动选定片源后只读这一家。旧版测速后没有启用的片源时，可在首页点「重新启用」或打开「管理片源」逐个选择，无需清空记录。

首页和搜索都读不到片源时，页面会按本次请求统计连接失败、超时、HTTP 错误和格式不符。浏览器不会告诉网页连接失败是否由跨域限制引起。如果能在新标签页打开片源，可点「手动读片单」，选择片源，打开片单或搜索结果，复制整页 JSON 回来粘贴或选择下载的文件。支持含分集地址的苹果 CMS 片单，最多读取前 100 条。仅在当前页面内存中保留最近一次手动读取的片单，刷新或清理缓存后清除。实际播放仍需手机能访问对应视频。

浏览器无法确认的源会保留，测速不会自动停用。手机支持原生 HLS 播放时，网页播放器读取清单或分片出现网络错误会尝试交给系统播放。若中转也不可用、视频仅支持明文 HTTP 或设备无法解码，请切换片源。安卓 App 继续使用原生请求。

## 本地验证

在项目根目录执行 `python -B server.py 8765`，然后访问 `http://127.0.0.1:8765/`。也可从完整检出构建 Docker 镜像，容器默认监听 7860 端口。不建议只上传部分文件。浏览器播放受片源跨域限制，Android 内使用原生请求。

旧后台首次启用需要在部署环境中设置独立的 `NOVAHUB_ADMIN_PWD`。未配置时，新库不创建管理员密码。已初始化的数据库需在管理端另行修改旧密码。不要将密码写入代码或构建文件。

## 资源和构建

- 点播目录参考 [项目订阅](https://gist.github.com/Shupian0510/2d02c1377bcec7c4cbb4abdc7cee0baa)，直播参考 [IPTV-org](https://github.com/iptv-org/iptv)。频道会受地区、网络和节目安排影响。
- 先更新根目录和 `web-version.json` 的版本与构建号，再执行 `python -B ops/sync_web_assets.py`。脚本统一资源版本、生成摘要、同步 docs 和 Android 内置目录。`--check` 只校验。
- 执行 `python -B -m unittest discover -s tests` 和 `node --test --test-isolation=none "tests/*.cjs"`。旧版专属用例在完整 Git 历史的检出中用 `python -B ops/test_legacy_web.py` 对 V2 前端运行。
- 安装包由 GitHub Actions 签名构建。独立构建分支只产出可下载的构建附件。正式发布只在 main 流程中执行。

## 数据与维护

后端启动后自动执行 SQLite 在线一致性备份，每 24 小时生成一份，经完整性检查后保留最近 14 份；失败时每小时重试。默认备份目录为数据库所在目录下的 `backups/`，可用 `NOVAHUB_BACKUP_DIR` 指定。运行 `python3 backup_db.py --output-dir /你的备份目录 --keep 14` 可手工备份，支持包含 WAL 中的已提交数据。请将验证后的备份定期复制到另一台设备。

容器中的 `/app/data` 必须映射持久化存储；仅保存在容器可写层的数据库和备份不能抵御容器重建。可设置 `NOVAHUB_DB_PATH=/data/novahub.db` 及 `NOVAHUB_BACKUP_DIR=/data/backups`，并确保运行用户具有写权限。

Termux 使用已纳入版本管理的 `ops/auto_tunnel.py` 与 `ops/watchdog.py`。在平板完整代码目录运行 `bash ops/install_termux.sh` 安装代码，再按运维手册精准重启；脚本保留数据库、密钥及当前隧道状态，不自动重启。所有新增 Python 模块与 `sources.json` 必须和 `server.py` 一起更新。

本次安全更新后原有登录会话失效，需要重新登录；以后重置密码会立即撤销对应账号旧会话。直播代理使用独立的短期只读媒体票据。Android 正式发布必须配置签名密钥，缺少凭证或验签失败将终止构建。
