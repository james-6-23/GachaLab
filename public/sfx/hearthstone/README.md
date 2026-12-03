# 炉石酒馆风自定义音频覆盖槽位 (Custom Hearthstone Audio Overrides)

当「设置 → 音效风格」处于 **炉石酒馆** 时，游戏默认会使用内置的 Web Audio 实时合成音效与酒馆配乐（零外部依赖、开箱即响）。

如果你手头有自己准备的 `.mp3` / `.ogg` / `.wav` 音频（例如炉石原版开包音效、旅店老板「哇！传说！/ 金色传说！」语音或酒馆 BGM），可以把音频文件放到当前目录 `public/sfx/hearthstone/` 下，并在 `manifest.json` 中登记文件名。登记后的槽位会自动优先播放你的音频，未登记的槽位继续使用内置合成音效无缝补齐。

## 配置示例 (`manifest.json`)

```json
{
  "files": {
    "pack_open": "pack_open.mp3",
    "rare": "rare_reveal.mp3",
    "epic": "epic_reveal.mp3",
    "legendary": "legendary_reveal.mp3",
    "golden_legendary": "golden_legendary_reveal.mp3",
    "rare_vo": "innkeeper_rare.mp3",
    "epic_vo": "innkeeper_epic.mp3",
    "legendary_vo": "innkeeper_legendary.mp3",
    "golden_legendary_vo": "innkeeper_golden_legendary.mp3",
    "bgm": "tavern_bgm.mp3"
  },
  "gains": {
    "bgm": 0.45,
    "legendary_vo": 1.15
  }
}
```

## 支持的槽位键名

| 槽位键 | 触发时机 | 说明 |
| --- | --- | --- |
| `common` / `rare` / `epic` / `legendary` / `golden_legendary` | 翻开 N / R / SR / SSR / UR 卡片 | 替换对应稀有度的开卡主音效 |
| `rare_vo` / `epic_vo` / `legendary_vo` / `golden_legendary_vo` | 翻开 R / SR / SSR / UR 卡片 | **叠加播放**的旅店老板语音槽位（不覆盖号角配乐） |
| `pack_open` (或 `burst`) | 卡包爆开瞬间 | 替换开包爆裂音效 |
| `pack_tear` (或 `tear`) | 撕开卡包封口 | 替换开包撕裂/蓄力音效 |
| `card_deal` (或 `spreadDeal`) | 多卡平铺发牌 | 替换牌面拍桌发牌音效 |
| `hover_rare` / `hover_epic` / `hover_legendary` / `hover_golden_legendary` | 翻卡前发光蓄力 | 替换卡背蓄力发光音效 |
| `ui_click` (或 `tick`) / `ui_nav` (或 `nav`) | 按钮点击 / 页面切换 | 替换界面交互音效 |
| `quest_complete` (或 `levelUp` / `trophyUnlock`) | 升级 / 奖杯解锁 | 替换任务完成号角 |
| `bgm` (或 `tavern_bgm`) | 酒馆背景音乐 | 替换内置凯尔特酒馆循环配乐 |

> 提示：`files` 中的路径仅允许当前目录内的相对文件名（不允许 `..` 或外部 URL）。修改 `manifest.json` 后刷新页面即可生效。
