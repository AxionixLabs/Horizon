# Iris 客户端主题接口

内网客户端统一访问 Horizon 网关 `http://192.168.2.82`。两个接口均可直接请求，无需登录或携带令牌。

## 查询主题

`GET http://192.168.2.82/iris/themes/index.json`

成功返回 HTTP 200、`application/json`、`Cache-Control: no-store`。每次刷新重新请求。以下示例只展示一个主题。

```json
{
  "schemaVersion": 1,
  "themes": [
    {
      "id": "classic",
      "name": "经典",
      "description": "简洁面板与 Windows 原生毛玻璃",
      "version": "4.0.0",
      "size": 73648,
      "sha256": "40834fdbe0447accb65af6737d1e41a3b507a397f5dd591657ca20f68bd4b035",
      "downloadUrl": "/iris/themes/classic.iristheme"
    }
  ]
}
```

- `schemaVersion` 是列表协议版本。主题包内的主题清单使用 Iris v5。
- `themes` 只列出启用的主题。按 `id` 匹配本地主题，按 `version` 比较版本，按 `sha256` 判断包内容是否改变。单个主题详情可从数组按 ID 获取。
- `name`、`description` 为目录展示信息。`size` 为完整包字节数，`sha256` 为完整包原始字节的 SHA-256 小写十六进制值。

## 下载主题包

使用列表中的 `downloadUrl`，以网关为基址解析，限制为同源的 `/iris/themes/` 路径。例如：

`GET http://192.168.2.82/iris/themes/classic.iristheme`

成功返回 HTTP 200、`application/octet-stream`。支持 HEAD 查询长度。先将响应写入临时文件，核对完整长度和 SHA-256，再按客户端原有规则校验主题包及其 ID、版本，成功后替换本地文件。

若下载返回 404 或校验失败，重新读取索引确认是否发生替换、停用或删除。查询失败、协议版本不支持或包校验失败时保留本地可用主题。
