# Vipmaxai

Max AI 中文网站，部署于 [vipmaxai.com](https://vipmaxai.com/)。

## 内容后台

后台地址：[vipmaxai.com/admin.html](https://vipmaxai.com/admin.html)

后台直接在浏览器中读写本仓库的 GitHub 内容，无需服务器：

- `content.json` 保存首页、五个栏目、抖音与小红书、关于和页脚内容。
- 上传的新图片会压缩并保存到 `assets/uploads/`。
- 保存后会在 `main` 分支生成提交，GitHub Pages 通常会在 1 分钟内自动更新。

## 创建登录 Token

后台不会保存 GitHub 密码。第一次使用前，创建一个仅限本仓库的 Fine-grained personal access token：

1. 打开 GitHub 的 [Fine-grained token 创建页](https://github.com/settings/personal-access-tokens/new)。
2. Token name 可填写 `Max AI Studio`，Expiration 按需要选择。
3. Repository access 选择 `Only select repositories`，只勾选 `gupingqing/vipmaxai`。
4. Repository permissions 只授予 `Contents: Read and write`。
5. 生成 Token 后回到后台登录。Token 仅保存在当前浏览器标签页的 `sessionStorage`，关闭标签页或退出后即清除。

如果 Token 丢失，删除旧 Token 并重新创建一个即可，不需要修改网站代码。

## 直接维护

也可以直接编辑 `content.json` 并提交到 `main`。正文支持轻量 Markdown：空行分段，以 `### ` 开头的行为小标题。

抖音和小红书主页地址在后台“抖音与小红书”中填写；留空时，页面会保留平台入口并提示通过邮件联系。
