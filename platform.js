import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { initializeEngine, makeThing } = require('./accessory-engine.cjs');

const PLUGIN_NAME = 'homebridge-mqttthingplus';
const PLATFORM_NAME = 'mqttthingplus';

function serviceId(service) {
  return `${service.UUID}:${service.subtype || ''}`;
}

function matterXyFromHsv(hueDegrees, saturationPercent, brightnessPercent = 100) {
  const hue = ((Number(hueDegrees) % 360) + 360) % 360 / 60;
  const saturation = Math.max(0, Math.min(100, Number(saturationPercent))) / 100;
  const value = Math.max(0, Math.min(100, Number(brightnessPercent))) / 100;
  const chroma = value * saturation;
  const secondary = chroma * (1 - Math.abs((hue % 2) - 1));
  let rgb;
  if (hue < 1) rgb = [chroma, secondary, 0];
  else if (hue < 2) rgb = [secondary, chroma, 0];
  else if (hue < 3) rgb = [0, chroma, secondary];
  else if (hue < 4) rgb = [0, secondary, chroma];
  else if (hue < 5) rgb = [secondary, 0, chroma];
  else rgb = [chroma, 0, secondary];
  const offset = value - chroma;
  const linear = rgb.map((channel) => {
    const srgb = channel + offset;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const X = linear[0] * 0.4124 + linear[1] * 0.3576 + linear[2] * 0.1805;
  const Y = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  const Z = linear[0] * 0.0193 + linear[1] * 0.1192 + linear[2] * 0.9505;
  const sum = X + Y + Z;
  return sum > 0 ? { currentX: Math.round(X / sum * 65535), currentY: Math.round(Y / sum * 65535) } : { currentX: 0, currentY: 0 };
}

function hsvFromMatterXy(targetX, targetY) {
  const x = Math.max(0, Math.min(65535, Number(targetX))) / 65535;
  const y = Math.max(0, Math.min(65535, Number(targetY))) / 65535;
  if (!Number.isFinite(x) || !Number.isFinite(y) || y <= 0 || x + y > 1.0001) {
    throw new Error('Matter XY color coordinates are outside the supported range.');
  }
  const Y = 1;
  const X = (Y / y) * x;
  const Z = (Y / y) * (1 - x - y);
  const linearRgb = [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.2040 * Y + 1.0570 * Z,
  ].map((channel) => Math.max(0, channel));
  const max = Math.max(...linearRgb);
  if (max === 0) return { hue: 0, saturation: 0 };
  const rgb = linearRgb.map((channel) => {
    const normalized = channel / max;
    return normalized <= 0.0031308 ? normalized * 12.92 : 1.055 * (normalized ** (1 / 2.4)) - 0.055;
  });
  const [red, green, blue] = rgb;
  const high = Math.max(red, green, blue);
  const low = Math.min(red, green, blue);
  const delta = high - low;
  let hue;
  if (delta === 0) hue = 0;
  else if (high === red) hue = 60 * (((green - blue) / delta) % 6);
  else if (high === green) hue = 60 * ((blue - red) / delta + 2);
  else hue = 60 * ((red - green) / delta + 4);
  return { hue: (hue + 360) % 360, saturation: high === 0 ? 0 : delta / high * 100 };
}

export class MQTTThingPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.cachedAccessories = new Map();
    this.cachedMatterAccessories = new Map();
    this.registeredUUIDs = new Set();
    this.matterAccessories = [];
    this.pendingMatterUpdates = new Map();
    this.matterRegistered = false;
    this.started = false;

    initializeEngine(api);
    api.on('didFinishLaunching', () => this.start());
  }

  configureAccessory(accessory) {
    this.cachedAccessories.set(accessory.UUID, accessory);
  }

  configureMatterAccessory(accessory) {
    this.cachedMatterAccessories.set(accessory.UUID, accessory);
  }

  async start() {
    if (this.started) return;
    this.started = true;

    const configured = Array.isArray(this.config.devices) ? this.config.devices : [];
    if (!configured.length) {
      this.log.warn('No devices are configured. Add the former mqttthing accessory configurations to this platform’s "devices" array.');
    }

    for (const deviceConfig of configured) {
      this.registerDevice(deviceConfig);
    }

    try {
      await this.registerMatterDevices();
    } catch (error) {
      this.log.error(`Could not register Matter devices: ${error.message}`);
    }

    for (const [uuid, accessory] of this.cachedAccessories) {
      if (!this.registeredUUIDs.has(uuid)) {
        this.log.info(`Removing cached device no longer in the platform config: ${accessory.displayName}`);
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      }
    }
  }

  registerDevice(deviceConfig) {
    if (!deviceConfig || !deviceConfig.name || !deviceConfig.type) {
      this.log.error('Skipping a device config without both "name" and "type".');
      return;
    }

    // The old accessory plugin used "mqttthing:<display name>" as its HAP
    // UUID input. Keep that input for migrated configs to retain HomeKit identity.
    const stableId = deviceConfig.id || deviceConfig.name;
    const uuidInput = deviceConfig.uuid || (deviceConfig.id
      ? `mqttthingplus:${stableId}`
      : `mqttthing:${stableId}`);
    const uuid = this.api.hap.uuid.generate(uuidInput);
    if (this.registeredUUIDs.has(uuid)) {
      this.log.error(`Skipping duplicate device identity: ${deviceConfig.name}`);
      return;
    }
    this.registeredUUIDs.add(uuid);
    let accessory = this.cachedAccessories.get(uuid);
    const isNew = !accessory;

    if (isNew) {
      accessory = new this.api.platformAccessory(deviceConfig.name, uuid);
    } else if (accessory.displayName !== deviceConfig.name) {
      accessory.updateDisplayName(deviceConfig.name);
    }

    const normalizedConfig = { ...deviceConfig };
    delete normalizedConfig.accessory;
    delete normalizedConfig.platform;

    const thing = makeThing(this.log, normalizedConfig, this.api, accessory);
    const services = thing.getServices();
    if (!services.length) {
      this.log.error(`No HomeKit services were created for ${deviceConfig.name}; leaving its cached accessory untouched.`);
      return;
    }

    // Reuse matching service instances from the cache, then remove obsolete
    // services and add new ones. This keeps existing HAP IDs stable where the
    // service definition has not changed.
    const wanted = new Set(services.map(serviceId));
    for (const current of [...accessory.services]) {
      if (!wanted.has(serviceId(current))) {
        accessory.removeService(current);
      }
    }
    for (const service of services) {
      if (!accessory.services.includes(service)) {
        const previous = accessory.services.find((current) => serviceId(current) === serviceId(service));
        if (previous) accessory.removeService(previous);
        accessory.addService(service);
      }
    }

    for (const controller of thing.getControllers()) {
      accessory.configureController(controller);
    }

    accessory.context.mqttThingPlus = {
      id: stableId,
      name: deviceConfig.name,
      type: deviceConfig.type,
    };
    const matterAccessory = this.makeMatterAccessory(uuid, deviceConfig, thing);
    if (matterAccessory) this.matterAccessories.push(matterAccessory);
    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.log.info(`Added device: ${deviceConfig.name}`);
    } else {
      this.api.updatePlatformAccessories([accessory]);
      this.log.info(`Restored device: ${deviceConfig.name}`);
    }
  }

  makeMatterAccessory(uuid, config, thing) {
    const matter = this.api.matter;
    if (!matter || !thing.getState || !thing.onStateChanged || !thing.setMatterProperty) return null;

    const state = thing.getState();
    const getNumber = (key, scale = 1) => {
      const value = Number(state[key]);
      return Number.isFinite(value) ? Math.round(value * scale) : null;
    };
    const getDecimal = (key) => {
      const value = Number(state[key]);
      return Number.isFinite(value) ? value : null;
    };
    const bool = (key) => !!state[key];
    const canMatterRgbColor = !!(config.topics?.setRGB || config.topics?.setRGBW || config.topics?.setRGBWW);
    const outletClusters = { onOff: { onOff: bool('on') } };
    if (config.type === 'outlet') {
      const powerMeasurement = {};
      if (config.topics?.getWatts) powerMeasurement.activePower = getNumber('currentConsumption', 1000) ?? 0;
      if (config.topics?.getVolts) powerMeasurement.voltage = getNumber('voltage', 1000) ?? 0;
      if (config.topics?.getAmperes) powerMeasurement.activeCurrent = getNumber('electricCurrent', 1000) ?? 0;
      if (Object.keys(powerMeasurement).length) outletClusters.electricalPowerMeasurement = powerMeasurement;

      if (config.topics?.getTotalConsumption || (config.history && config.topics?.getWatts)) {
        outletClusters.electricalEnergyMeasurement = {
          cumulativeEnergyImported: { energy: getNumber('totalConsumption', 1_000_000) ?? 0 },
        };
      }
    }
    const airQualityClusters = { airQuality: { airQuality: 0 } };
    if (config.topics?.getPM2_5Density) {
      airQualityClusters.pm25ConcentrationMeasurement = {
        measuredValue: getDecimal('pm2_5density'),
        measurementUnit: 4,
      };
    }
    const basicLight = () => config.topics?.setBrightness
      ? ['DimmableLight', { onOff: { onOff: bool('on') }, levelControl: { currentLevel: Math.max(1, getNumber('brightness', 2.54) ?? 254), minLevel: 1, maxLevel: 254 } }]
      : ['OnOffLight', { onOff: { onOff: bool('on') } }];
    const canMatterColorTemperature = !!config.topics?.setColorTemperature;
    const canMatterHueSaturation = !!config.topics?.setHSV || (!!config.topics?.setHue && !!config.topics?.setSaturation) || canMatterRgbColor;
    const colorTemperatureLight = () => ['ColorTemperatureLight', {
      onOff: { onOff: bool('on') },
      levelControl: { currentLevel: Math.max(1, getNumber('brightness', 2.54) ?? getNumber('bri', 2.54) ?? 254), minLevel: 1, maxLevel: 254 },
      colorControl: {
        colorMode: 2,
        colorTemperatureMireds: getNumber('colorTemperature') ?? config.minColorTemperature ?? 140,
        colorTempPhysicalMinMireds: config.minColorTemperature ?? 140,
        colorTempPhysicalMaxMireds: config.maxColorTemperature ?? 500,
        ...(canMatterHueSaturation ? {
          currentHue: getNumber('hue', 254 / 360) ?? 0,
          currentSaturation: getNumber('saturation', 254 / 100) ?? getNumber('sat', 254 / 100) ?? 0,
        } : {}),
      },
    }];
    const colorLight = () => ['ExtendedColorLight', {
      onOff: { onOff: bool('on') },
      levelControl: { currentLevel: Math.max(1, getNumber('brightness', 2.54) ?? getNumber('bri', 2.54) ?? 254), minLevel: 1, maxLevel: 254 },
      colorControl: {
        colorMode: 0,
        currentHue: getNumber('hue', 254 / 360) ?? 0,
        currentSaturation: getNumber('saturation', 254 / 100) ?? getNumber('sat', 254 / 100) ?? 0,
        ...matterXyFromHsv(state.hue ?? 0, state.saturation ?? state.sat ?? 0, state.brightness ?? state.bri ?? 100),
        ...(canMatterColorTemperature ? {
          colorTemperatureMireds: getNumber('colorTemperature') ?? config.minColorTemperature ?? 140,
          colorTempPhysicalMinMireds: config.minColorTemperature ?? 140,
          colorTempPhysicalMaxMireds: config.maxColorTemperature ?? 500,
        } : {}),
      },
    }];
    const genericLight = canMatterHueSaturation ? colorLight()
      : (canMatterColorTemperature ? colorTemperatureLight() : basicLight());
    const descriptor = {
      lightbulb: genericLight,
      'lightbulb-OnOff': ['OnOffLight', { onOff: { onOff: bool('on') } }],
      'lightbulb-Dimmable': ['DimmableLight', { onOff: { onOff: bool('on') }, levelControl: { currentLevel: Math.max(1, getNumber('brightness', 2.54) ?? 254), minLevel: 1, maxLevel: 254 } }],
      'lightbulb-White': ['DimmableLight', { onOff: { onOff: bool('on') }, levelControl: { currentLevel: Math.max(1, getNumber('brightness', 2.54) ?? 254), minLevel: 1, maxLevel: 254 } }],
      'lightbulb-ColTemp': canMatterHueSaturation ? colorLight() : (canMatterColorTemperature ? colorTemperatureLight() : basicLight()),
      'lightbulb-Colour': canMatterHueSaturation ? colorLight() : basicLight(),
      'lightbulb-HSV': canMatterHueSaturation ? colorLight() : basicLight(),
      'lightbulb-RGB': canMatterHueSaturation ? colorLight() : basicLight(),
      'lightbulb-RGBW': canMatterHueSaturation ? colorLight() : basicLight(),
      'lightbulb-RGBWW': canMatterHueSaturation ? colorLight() : basicLight(),
      // MQTT-Thing's HomeKit "switch" is a controllable relay, so expose it
      // as an on/off Matter outlet rather than a physical Matter switch input.
      switch: ['OnOffOutlet', { onOff: { onOff: bool('on') } }],
      outlet: ['OnOffOutlet', outletClusters],
      humiditySensor: ['HumiditySensor', { relativeHumidityMeasurement: { measuredValue: getNumber('currentRelativeHumidity', 100) } }],
      temperatureSensor: ['TemperatureSensor', { temperatureMeasurement: { measuredValue: getNumber('currentTemperature', 100) } }],
      motionSensor: ['MotionSensor', { occupancySensing: { occupancy: { occupied: bool('motionDetected') }, occupancySensorType: 0, occupancySensorTypeBitmap: { pir: true } } }],
      contactSensor: ['ContactSensor', { booleanState: { stateValue: bool('contactSensorState') } }],
      leakSensor: ['LeakSensor', { booleanState: { stateValue: bool('leakDetected') } }],
      airQualitySensor: ['AirQualitySensor', airQualityClusters],
    }[config.type];

    if (!descriptor || !matter.deviceTypes[descriptor[0]]) return null;

    const [type, clusters] = descriptor;
    const updateMatter = (property, value) => {
      const update = matterUpdateFor(config.type, property, value, thing.getState());
      if (update && Object.hasOwn(clusters, update.cluster)) {
        if (!this.matterRegistered) {
          const pending = this.pendingMatterUpdates.get(uuid) || {};
          pending[update.cluster] = { ...pending[update.cluster], ...update.state };
          this.pendingMatterUpdates.set(uuid, pending);
        } else {
          matter.updateAccessoryState(uuid, update.cluster, update.state).catch((error) => {
            this.log.warn(`Could not update Matter state for ${config.name}: ${error.message}`);
          });
        }
      }
    };
    thing.onStateChanged(updateMatter);

    const handlers = {};
    if (['switch', 'outlet', 'lightbulb', 'lightbulb-OnOff', 'lightbulb-Dimmable', 'lightbulb-White', 'lightbulb-ColTemp', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'].includes(config.type)
      && (config.topics?.setOn || config.topics?.setBrightness || config.topics?.setHSV || canMatterRgbColor)) {
      handlers.onOff = {
        on: async () => thing.setMatterProperty('on', true),
        off: async () => thing.setMatterProperty('on', false),
      };
    }
    if (['lightbulb', 'lightbulb-Dimmable', 'lightbulb-White', 'lightbulb-ColTemp', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'].includes(config.type)
      && (config.topics?.setBrightness || config.topics?.setHSV || canMatterRgbColor)) {
      handlers.levelControl = {
        moveToLevel: async (args = {}) => thing.setMatterProperty('brightness', Math.round((args.level ?? 1) * 100 / 254)),
      };
    }
    if (type === 'ColorTemperatureLight' && canMatterColorTemperature) {
      handlers.colorControl ||= {};
      Object.assign(handlers.colorControl, {
        moveToColorTemperatureLogic: async (args = {}) => thing.setMatterProperty('colorTemperature', args.colorTemperatureMireds),
      });
    }
    if (type === 'ExtendedColorLight' && canMatterHueSaturation) {
      handlers.colorControl ||= {};
      Object.assign(handlers.colorControl, {
        moveToHueAndSaturationLogic: async (args = {}) => {
          thing.setMatterColor(Math.round((args.hue ?? 0) * 360 / 254), Math.round((args.saturation ?? 0) * 100 / 254));
        },
        moveToHueLogic: async (args = {}) => thing.setMatterProperty('hue', Math.round((args.targetHue ?? 0) * 360 / 254)),
        moveToSaturationLogic: async (args = {}) => thing.setMatterProperty('saturation', Math.round((args.targetSaturation ?? 0) * 100 / 254)),
        moveToColorLogic: async (args = {}) => {
          const hsv = hsvFromMatterXy(args.targetX, args.targetY);
          thing.setMatterColor(hsv.hue, hsv.saturation);
          await matter.updateAccessoryState(uuid, 'colorControl', {
            colorMode: 1,
            currentX: Math.max(0, Math.min(65535, Math.round(args.targetX))),
            currentY: Math.max(0, Math.min(65535, Math.round(args.targetY))),
          });
        },
      });
    }

    return {
      UUID: uuid,
      displayName: config.name,
      deviceType: matter.deviceTypes[type],
      manufacturer: config.manufacturer || 'mqttthing',
      model: config.model || config.type,
      serialNumber: config.serialNumber || `${config.name}`,
      firmwareRevision: config.firmwareRevision,
      context: { id: config.id || config.name, type: config.type },
      clusters,
      handlers,
    };
  }

  async registerMatterDevices() {
    const matter = this.api.matter;
    if (!matter) return;
    const current = new Set(this.matterAccessories.map((accessory) => accessory.UUID));
    const stale = [...this.cachedMatterAccessories.values()].filter((accessory) => !current.has(accessory.UUID));
    if (stale.length) {
      await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      this.log.info(`Removed ${stale.length} cached Matter device${stale.length === 1 ? '' : 's'} no longer supported by the current config.`);
    }
    if (!this.matterAccessories.length) return;
    // Matter platform accessories must be registered on every Homebridge launch,
    // including accessories restored from Homebridge's cache.
    await matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, this.matterAccessories);
    this.matterRegistered = true;
    for (const accessory of this.matterAccessories) {
      const stateUpdates = initialMatterUpdates(accessory.clusters);
      for (const update of stateUpdates) {
        const pending = this.pendingMatterUpdates.get(accessory.UUID)?.[update.cluster] || {};
        await matter.updateAccessoryState(accessory.UUID, update.cluster, { ...update.state, ...pending });
      }
      this.pendingMatterUpdates.delete(accessory.UUID);
    }
  }
}

function matterUpdateFor(type, property, value, currentState = {}) {
  const xy = matterXyFromHsv(
    property === 'hue' ? value : currentState.hue ?? 0,
    ['saturation', 'sat'].includes(property) ? value : currentState.saturation ?? currentState.sat ?? 0,
    currentState.brightness ?? currentState.bri ?? 100,
  );
  const mappings = {
    on: ['onOff', { onOff: !!value }],
    brightness: ['levelControl', { currentLevel: Math.max(1, Math.round(Number(value) * 254 / 100)) }],
    bri: ['levelControl', { currentLevel: Math.max(1, Math.round(Number(value) * 254 / 100)) }],
    currentRelativeHumidity: ['relativeHumidityMeasurement', { measuredValue: Math.round(Number(value) * 100) }],
    currentTemperature: ['temperatureMeasurement', { measuredValue: Math.round(Number(value) * 100) }],
    colorTemperature: ['colorControl', { colorMode: 2, colorTemperatureMireds: Number(value) }],
    hue: ['colorControl', { colorMode: 0, currentHue: Math.round(Number(value) * 254 / 360), ...xy }],
    saturation: ['colorControl', { colorMode: 0, currentSaturation: Math.round(Number(value) * 254 / 100), ...xy }],
    sat: ['colorControl', { colorMode: 0, currentSaturation: Math.round(Number(value) * 254 / 100), ...xy }],
    motionDetected: ['occupancySensing', { occupancy: { occupied: !!value } }],
    contactSensorState: ['booleanState', { stateValue: !!value }],
    leakDetected: ['booleanState', { stateValue: !!value }],
    currentConsumption: ['electricalPowerMeasurement', { activePower: Math.round(Number(value) * 1000) }],
    voltage: ['electricalPowerMeasurement', { voltage: Math.round(Number(value) * 1000) }],
    electricCurrent: ['electricalPowerMeasurement', { activeCurrent: Math.round(Number(value) * 1000) }],
    totalConsumption: ['electricalEnergyMeasurement', { cumulativeEnergyImported: { energy: Math.round(Number(value) * 1_000_000) } }],
    pm2_5density: ['pm25ConcentrationMeasurement', { measuredValue: Number(value) }],
  };
  const mapping = mappings[property];
  if (!mapping) return null;
  const eligible = {
    on: ['switch', 'outlet', 'lightbulb', 'lightbulb-OnOff', 'lightbulb-Dimmable', 'lightbulb-White'],
    brightness: ['lightbulb', 'lightbulb-Dimmable', 'lightbulb-White'],
    bri: ['lightbulb', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'],
    colorTemperature: ['lightbulb', 'lightbulb-ColTemp'],
    hue: ['lightbulb', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'],
    saturation: ['lightbulb', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'],
    sat: ['lightbulb', 'lightbulb-Colour', 'lightbulb-HSV', 'lightbulb-RGB', 'lightbulb-RGBW', 'lightbulb-RGBWW'],
    currentRelativeHumidity: ['humiditySensor'],
    currentTemperature: ['temperatureSensor'],
    motionDetected: ['motionSensor'],
    contactSensorState: ['contactSensor'],
    leakDetected: ['leakSensor'],
    currentConsumption: ['outlet'],
    voltage: ['outlet'],
    electricCurrent: ['outlet'],
    totalConsumption: ['outlet'],
    pm2_5density: ['airQualitySensor'],
  };
  if (!eligible[property].includes(type) || (typeof value === 'number' && !Number.isFinite(value))) return null;
  return { cluster: mapping[0], state: mapping[1] };
}

function initialMatterUpdates(clusters) {
  return Object.entries(clusters || {}).map(([cluster, state]) => ({ cluster, state }));
}
