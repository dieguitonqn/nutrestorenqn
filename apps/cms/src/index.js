const { registerEmailSettings } = require("./utils/email-settings");
const { processNotifications } = require("./api/order/utils/notifications");
let timer;
let running;

module.exports = {
  register({ strapi }) { registerEmailSettings(strapi); },
  bootstrap({ strapi }) {
    const tick = () => {
      if (running) return;
      running = processNotifications(strapi)
        .catch(() => strapi.log.warn("No se pudo procesar la cola de avisos de pedidos"))
        .finally(() => { running = null; });
    };
    timer = setInterval(tick, 30000);
    timer.unref();
    tick();
  },
  async destroy() { clearInterval(timer); await running; },
};
