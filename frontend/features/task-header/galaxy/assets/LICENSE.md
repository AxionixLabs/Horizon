# 每日星空背景来源

以下六套背景来自 ESO 官方影像库。按照 [ESO 使用条款](https://www.eso.org/public/copyright/)以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用并改编，逐图保留完整署名及可点击来源；页面右下角随实际显示的背景更新署名，注明“已调整”。

| 背景 | 来源 | 完整署名 | 原图像素 |
| --- | --- | --- | --- |
| 银河 | [The Milky Way panorama](https://www.eso.org/public/images/eso0932a/) | ESO/S. Brunier | 6000 × 3000 |
| 船底座 | [The Carina Nebula in infrared light](https://www.eso.org/public/images/eso1828a/) | ESO/J. Emerson/M. Irwin/J. Lewis | 11800 × 12608 |
| M78 | [Messier 78: a reflection nebula in Orion](https://www.eso.org/public/images/eso1105a/) | ESO/Igor Chekalin | 8679 × 8411 |
| 猎户座 | [The Orion Nebula](https://www.eso.org/public/images/eso1103a/) | ESO/Igor Chekalin | 8948 × 8597 |
| 蛇夫座 | [Infrared view of the Rho Ophiuchi star-forming region](https://www.eso.org/public/images/eso1234c/) | NASA/JPL-Caltech/WISE Team | 10282 × 10100 |
| Gum 15 | [The Gum 15 star formation region](https://www.eso.org/public/images/eso1420a/) | ESO | 8660 × 7419 |

下载地址统一为 `https://cdn.eso.org/images/large/<影像编号>.jpg`。

## 资源制作

- 保留已有银河背景：旋转 9°、裁切、降低饱和度和亮度、调整色调。
- 新增五套影像分别裁切横屏及竖屏构图，降低亮度、压缩高光、调整饱和度及色调；不模糊、不放大原图，不代表原始观测数据的科学配色。
- 每套横图为 2560 × 960、4096 × 1536、5600 × 2100；竖图为 720 × 1280、1440 × 2560，均为 WebP。
- 新增影像的可复现制作脚本：[prepare-galaxy-backgrounds.py](../../../../../scripts/prepare-galaxy-backgrounds.py)，需要 Python 和 Pillow。命令：`python scripts/prepare-galaxy-backgrounds.py`。
- 原图、校验摘要和预览保存在被忽略的 `.artifacts/daily-sky/`，不随网页部署。生产页面使用本地构建资源，不从 ESO 热链接图片。

此说明仅覆盖 `galaxy-background-*.webp`，不表示其他行星纹理采用同一许可。

## 死亡类地行星

`barren-atlas.webp` 为项目原创程序生成纹理，没有使用外部照片或地图。制作脚本为 [prepare-barren-planet.py](../../../../../scripts/prepare-barren-planet.py)，依赖 Python、Pillow 和 NumPy；运行 `python scripts/prepare-barren-planet.py` 可重建 56 帧自转图集。放大预览输出到 `.artifacts/overtime-galaxy/`，不随页面部署。场景只读取本地图集并复用现有光照，不在浏览器生成地形。
