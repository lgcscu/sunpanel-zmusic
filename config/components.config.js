/**
 * 组件配置
 * 一个微应用最多包含 3 个组件：配置页、正在播放卡片、音乐库主页面。
 */
import { WidgetConfig as ZMusicConfig } from '../src/components/widgetConfig.js';
import { Widget as ZMusicWidget } from '../src/components/widget.js';
import { MainPage as ZMusicMain } from '../src/components/mainPage.js';

export default {
  pages: {
    // 小部件配置页 / 连接设置页
    'zmusic-config': {
      component: ZMusicConfig,
      background: 'linear-gradient(135deg, #f5f7fa 0%, #e4ecf7 100%)',
      backgroundDark: '#1a1a1a',
      headerTextColor: '#2c3e50',
      headerTextColorDark: '#e8e8e8',
      width: 620,
      height: 640,
      resize: true,
      move: true,
      showFullscreenBtn: true,
    },

    // 音乐库主页面
    'zmusic-main': {
      component: ZMusicMain,
      type: 'main',
      background: 'linear-gradient(135deg, #f7f9fc 0%, #eef2f8 100%)',
      backgroundDark: '#141414',
      headerTextColor: '#2c3e50',
      headerTextColorDark: '#e8e8e8',
      width: 960,
      height: 700,
      resize: true,
      move: true,
      showFullscreenBtn: true,
    },
  },

  widgets: {
    'zmusic-now-playing': {
      component: ZMusicWidget,
      configComponentName: 'zmusic-config',
      widgetName: '$t:WIDGET_NAME',
      widgetDescription: '$t:WIDGET_DESCRIPTION',
      sort: 10,
      size: ['1x1', '1x2', '2x1', '2x2', '2x4', '1xfull', '4x4'],
      background: '',
    },
  },
};
