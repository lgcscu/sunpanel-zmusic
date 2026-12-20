/**
 * 极音乐 Sun-Panel 微应用配置
 *
 * 网络白名单说明：
 * 极音乐的服务地址由每个用户自行填写（内网 IP / DDNS 域名 / 端口都可能不同），
 * 平台不提供运行时修改白名单的能力，因此默认声明 '*'。
 * 如需收紧，可在打包时通过环境变量 ZMUSIC_HOSTS 指定，例如：
 *   ZMUSIC_HOSTS="192.168.1.10,192.168.1.10:8025,music.example.com" npm run pack
 * 注意平台的 host 匹配包含端口，IP 与 IP:端口 需要同时列出。
 */

const envHosts =
  typeof process !== 'undefined' && process.env && process.env.ZMUSIC_HOSTS
    ? process.env.ZMUSIC_HOSTS.split(',').map((item) => item.trim()).filter(Boolean)
    : [];

export default {
  // 配置文件格式版本
  appJsonVersion: '1.1',

  // 作者标识（发布到应用商店时请改成你自己的标识）
  author: 'lgc',

  // 应用唯一标识：作者-应用名
  microAppId: 'lgc-zmusic',

  version: '1.0.0',

  entry: 'main.js',

  icon: 'icon.png',

  debug: false,

  appInfo: {
    appName: '$t:APP_NAME',
    description: '$t:APP_DESCRIPTION',
    networkDescription: '$t:NETWORK_DESCRIPTION',
  },

  locales: {
    'zh-CN': 'zh-CN.json',
    'en-US': 'en-US.json',
  },

  defaultLocale: 'zh-CN',

  permissions: ['network', 'dataNode'],

  networkDomains: envHosts.length > 0 ? envHosts : ['*'],

  dataNodes: {
    // 用户的极音乐连接配置（含密码），仅当前登录账号可读写
    config: {
      scope: 'user',
      isPublic: false,
    },
  },
};
