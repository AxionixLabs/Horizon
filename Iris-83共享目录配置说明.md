# Iris 主题与更新包管理联调申请

请在 192.168.2.83 上为 Horizon 服务器 192.168.2.82 开通 Iris 主题和更新目录的 Samba 读写权限。Horizon 需要按版本读取清单、编辑更新说明与强制更新标记、增删附加文件，并同步维护校验值。

## 83 服务器

1. 复用现有 Samba 共享 `\\192.168.2.83\neewer-library\iris\releases` 和 `\\192.168.2.83\neewer-library\iris\themes`，对应目录 `/srv/neewer-data/library/iris/releases/` 和 `/srv/neewer-data/library/iris/themes/`。请确认 82 能访问 TCP 445。建议使用专用服务账号，写权限限定在这两个目录及其子目录，凭据通过安全渠道交付给 82 管理员。
2. 同时检查 Samba 共享权限和文件系统 ACL。账号需要列目录、读取文件、创建和移除暂存目录、写入文件、同一共享内跨目录重命名、替换及删除文件的权限。根目录需要能更新 `latest.json`，各版本目录需要能更新 `Version.json`、`SHA256SUMS.txt` 和附件。确保新文件及从暂存目录移入的文件继承网关用户 `www-data` 的读取权限和目录遍历权限。
3. 主题目录允许读取、导入、替换和删除 `<主题ID>/<主题ID>.iristheme`。明暗预览图放在对应主题子目录中。停用时同目录下的主题包重命名为 `.disabled-<主题ID>.iristheme`，启用时恢复。客户端从 `themes/index.json` 查询已启用主题，Horizon 保存时需要有权替换该文件。目录显示名称和说明保存到 `.horizon-themes.json`。允许服务账号读写点开头的文件和暂存目录，HTTP 继续禁止访问这些隐藏内容。
4. 保留现有 Nginx 下载策略，HTTP 仅开放 GET 和 HEAD，关闭目录索引，禁止访问隐藏目录、暂存文件和符号链接。JSON、TXT 继续使用 no-store。其他版本资源使用长期缓存，新增附件请使用唯一文件名。
5. 验收时请从 82 使用服务账号，在共享目录中用临时文件测试创建、写入、重命名、覆盖、读取、删除和清理目录。确认网关可以读取移入的测试文件，清理后访问返回 404。正式版本只读核对，保留现有版本和推荐指针。

## Iris 工具和 iOS 补丁下载

客户端通过 82 读取 [工具清单](http://192.168.2.82/iris/tools/index.json) 和 [iOS 补丁清单](http://192.168.2.82/iris/ios-pack/index.json)。清单中的相对下载路径也使用 82 地址。下载无需给 82 新增 Samba 挂载。

- 82 的 Nginx 在 `/iris/` 代理白名单中包含 `tools` 和 `ios-pack`，透传 Range 请求。仓库配置见 [platform.conf](deploy/nginx/platform.conf)。
- 83 使用 `neewer-gateway.service`，主配置为 `/srv/neewer-docs/gateway/nginx.conf`。在 `/etc/nginx/neewer-gateway.d/iris.server.conf` 的 Iris 目录白名单保留相同两个目录。文件位于 `/srv/neewer-data/library/iris/` 下，需确保 www-data 可读取。只允许 82 访问，保留扩展名、隐藏文件、符号链接及目录索引限制。
- 更新 83 配置后先运行 `nginx -t -c /srv/neewer-docs/gateway/nginx.conf`，通过后运行 `systemctl reload neewer-gateway`。从内网客户端通过 82 验证清单返回 200、分段下载返回 206、完整文件与清单 SHA-256 一致。

## 82 服务器配合事项

- 在启动 Horizon API 前，将上述 SMB 子目录持久挂载到宿主机 `/mnt/iris/releases` 和 `/mnt/iris/themes`，确保容器内 node 用户可读写。凭据由宿主机管理员管理。检查挂载确实来自 83，避免使用同名空目录。挂载就绪后重新创建 API 容器，使 Compose 的目录映射生效。
- 通过 Horizon 主题管理核对主题列表，用副本验证主题导入、启停、编辑、替换与删除。通过 Horizon 更新包管理查看版本，核对推荐版本、说明和文件列表。用隔离副本测试编辑、上传和删除，确认 `latest.json` 的 `metadataSha256` 与推荐版 `Version.json` 的 SHA-256 一致，且 `SHA256SUMS.txt` 与目录文件一致。
- 请回传挂载路径、权限测试结果和网关读取结果。
