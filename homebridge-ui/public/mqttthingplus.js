(() => {
  'use strict';

  const platformName = 'mqttthingplus';
  const host = window.homebridge;
  const status = document.getElementById('mqttthingplus-form-status');
  const formRoot = document.getElementById('mqttthingplus-form');
  let pluginConfigs = [];
  let platformConfig;
  let sourceSchema;
  let formSchema;
  let formModel;
  let topicKeys = [];
  let updateQueue = Promise.resolve();
  let updateTimer;
  let updateRevision = 0;

  const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const isPlatformConfig = (config) => config && config.platform === platformName;

  function isApplyObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value)
      && Object.prototype.hasOwnProperty.call(value, 'topic')
      && Object.prototype.hasOwnProperty.call(value, 'apply')
      && typeof value.topic === 'string'
      && typeof value.apply === 'string');
  }

  function makeTopicUiValue(value, hadValue) {
    if (isApplyObject(value)) {
      return {
        mode: 'topic', hadValue: true, originalValue: JSON.stringify(value),
        topic: value.topic, useApply: true, apply: value.apply, raw: '',
      };
    }
    if (typeof value === 'string' || !hadValue) {
      return {
        mode: 'topic', hadValue, originalValue: hadValue ? JSON.stringify(value) : '',
        topic: typeof value === 'string' ? value : '', useApply: false, apply: '', raw: '',
      };
    }
    return {
      mode: 'preserved', hadValue: true, originalValue: JSON.stringify(value),
      topic: '', useApply: false, apply: '', raw: JSON.stringify(value, null, 2),
    };
  }

  function toFormModel(config) {
    const model = clone(config);
    model.devices = Array.isArray(model.devices) ? model.devices : [];
    model.devices.forEach((device) => {
      const hadStartPub = Object.prototype.hasOwnProperty.call(device, 'startPub');
      const originalStartPub = device.startPub;
      if (Array.isArray(originalStartPub)) {
        device.startPubFormat = 'array';
        device.startPub = originalStartPub.map((entry) => ({
          ...(entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}),
          topic: entry?.topic ?? '',
          message: entry?.message ?? '',
        }));
      } else if (originalStartPub && typeof originalStartPub === 'object') {
        device.startPubFormat = 'object';
        device.startPub = Object.entries(originalStartPub).map(([topic, message]) => ({ topic, message: message ?? '' }));
      } else {
        device.startPubFormat = 'array';
        device.startPub = [];
      }
      device.startPubWasSet = hadStartPub;

      device.topics ||= {};
      const originalTopics = device.topics;
      const topics = { ...originalTopics };
      for (const key of topicKeys) {
        const hadValue = Object.prototype.hasOwnProperty.call(originalTopics, key);
        topics[key] = makeTopicUiValue(originalTopics[key], hadValue);
      }
      device.topics = topics;
    });
    return model;
  }

  function findBaseDevice(uiDevice, index) {
    const devices = platformConfig.devices || [];
    const identity = uiDevice.id || uiDevice.name;
    return (identity && devices.find((device) => (device.id || device.name) === identity)) || devices[index] || {};
  }

  function fromFormModel(model) {
    const next = { ...platformConfig, ...model, platform: platformName };
    const uiDevices = Array.isArray(model.devices) ? model.devices : [];
    next.devices = uiDevices.map((uiDevice, index) => {
      const baseDevice = findBaseDevice(uiDevice, index);
      const device = { ...baseDevice, ...uiDevice };
      const topics = { ...(device.topics || {}) };
      for (const key of topicKeys) {
        const uiValue = uiDevice.topics?.[key];
        if (!uiValue || typeof uiValue !== 'object') continue;
        if (uiValue.mode === 'preserved') {
          if (uiValue.hadValue) topics[key] = JSON.parse(uiValue.originalValue);
          continue;
        }

        let previous;
        try { previous = uiValue.originalValue ? JSON.parse(uiValue.originalValue) : undefined; } catch { previous = undefined; }
        const extras = isApplyObject(previous) ? { ...previous } : {};
        const useApply = uiValue.useApply && typeof uiValue.apply === 'string' && uiValue.apply.trim();
        if (useApply) {
          topics[key] = { ...extras, topic: uiValue.topic || '', apply: uiValue.apply };
        } else if (uiValue.topic !== '' || uiValue.hadValue) {
          delete extras.topic;
          delete extras.apply;
          topics[key] = Object.keys(extras).length ? { ...extras, topic: uiValue.topic || '' } : (uiValue.topic || '');
        } else {
          delete topics[key];
        }
      }
      device.topics = topics;

      const startEntries = Array.isArray(device.startPub) ? device.startPub : [];
      const cleanedEntries = startEntries.filter((entry) => entry && (entry.topic !== '' || entry.message !== ''));
      const format = device.startPubFormat || (Array.isArray(baseDevice.startPub)
        ? 'array'
        : (baseDevice.startPub && typeof baseDevice.startPub === 'object' ? 'object' : 'array'));
      const hadStartPub = Boolean(device.startPubWasSet) || Object.prototype.hasOwnProperty.call(baseDevice, 'startPub');
      const hasDuplicateTopics = new Set(cleanedEntries.map((entry) => entry.topic)).size !== cleanedEntries.length;
      if (format === 'object' && !hasDuplicateTopics) {
        const startPubMap = Object.fromEntries(cleanedEntries.map((entry) => [entry.topic, entry.message ?? '']));
        if (cleanedEntries.length || hadStartPub) device.startPub = startPubMap;
        else delete device.startPub;
      } else if (cleanedEntries.length || hadStartPub) {
        device.startPub = cleanedEntries.map(({ topic, message, ...extra }) => ({ ...extra, topic, message: message ?? '' }));
      } else {
        delete device.startPub;
      }
      delete device.startPubFormat;
      delete device.startPubWasSet;
      return device;
    });
    return next;
  }

  function pathParts(path) {
    return path.split('.').map((part) => ({ key: part.replace(/\[\]$/, ''), array: part.endsWith('[]') }));
  }

  function getPath(object, path, arrayIndices = []) {
    let value = object;
    let arrayIndex = 0;
    for (const part of pathParts(path)) {
      value = value?.[part.key];
      if (part.array) value = value?.[arrayIndices[arrayIndex++]];
    }
    return value;
  }

  function setPath(object, path, arrayIndices, value) {
    let target = object;
    let arrayIndex = 0;
    const parts = pathParts(path);
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      const last = index === parts.length - 1;
      if (part.array) {
        target[part.key] ||= [];
        const itemIndex = arrayIndices[arrayIndex++];
        if (itemIndex === undefined) return;
        if (last) target[part.key][itemIndex] = value;
        else target = target[part.key][itemIndex] ||= {};
      } else if (last) {
        if (value === undefined) delete target[part.key];
        else target[part.key] = value;
      } else {
        target[part.key] ||= {};
        target = target[part.key];
      }
    }
  }

  function getPropertySchema(path) {
    let definition = formSchema.schema;
    for (const part of pathParts(path)) {
      definition = definition?.properties?.[part.key];
      if (part.array) definition = definition?.items;
    }
    return definition;
  }

  function conditionMatches(condition, indices) {
    if (!condition?.functionBody) return true;
    try {
      return Boolean(new Function('model', 'arrayIndices', condition.functionBody)(formModel, indices)); // eslint-disable-line no-new-func
    } catch (error) {
      console.warn('Unable to evaluate a config field condition:', error.message);
      return false;
    }
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function labelFor(schema, path, layout) {
    return layout?.placeholder || schema?.title || pathParts(path).at(-1)?.key || '';
  }

  function setHelp(parent, schema) {
    if (!schema?.description) return;
    parent.append(makeElement('div', 'form-text', schema.description));
  }

  function createControl(schema, value, path, indices, layout = {}) {
    if (schema.type === 'boolean') {
      const wrap = makeElement('div', 'form-check mb-3');
      const input = makeElement('input', 'form-check-input');
      input.type = 'checkbox';
      input.checked = Boolean(value);
      const id = `field-${Math.random().toString(36).slice(2)}`;
      input.id = id;
      const label = makeElement('label', 'form-check-label', labelFor(schema, path, layout));
      label.htmlFor = id;
      input.addEventListener('change', () => {
        setPath(formModel, path, indices, input.checked);
        commitFormModel();
        renderForm();
      });
      wrap.append(input, label);
      setHelp(wrap, schema);
      return wrap;
    }

    const wrap = makeElement('div', layout.flex ? 'mb-3 flex-grow-1' : 'mb-3');
    const label = makeElement('label', 'form-label', labelFor(schema, path, layout));
    const inputId = `field-${Math.random().toString(36).slice(2)}`;
    label.htmlFor = inputId;

    const choices = schema.oneOf
      ? schema.oneOf.flatMap((option) => (option.enum || []).map((value) => ({ value, title: option.title || value })))
      : (schema.enum || []).map((value) => ({ value, title: value }));

    let input;
    if (choices.length) {
      input = makeElement('select', 'form-select');
      const emptyOption = makeElement('option', '', layout.placeholder || 'Select…');
      emptyOption.value = '';
      input.append(emptyOption);
      for (const choice of choices) {
        const option = makeElement('option', '', choice.title);
        option.value = String(choice.value);
        input.append(option);
      }
      input.value = value === undefined || value === null ? '' : String(value);
    } else if (schema.type === 'string' && schema.format === 'textarea') {
      input = makeElement('textarea', 'form-control');
      input.rows = layout.rows || 4;
      input.value = value ?? '';
    } else {
      input = makeElement('input', 'form-control');
      input.type = (schema.type === 'number' || schema.type === 'integer') ? 'number' : (layout.type || 'text');
      if (schema.type === 'number' || schema.type === 'integer') input.step = schema.type === 'integer' ? '1' : 'any';
      if (schema.minimum !== undefined) input.min = schema.minimum;
      if (schema.maximum !== undefined) input.max = schema.maximum;
      input.value = value ?? '';
    }

    input.id = inputId;
    if (layout.placeholder) input.placeholder = layout.placeholder;
    if (schema.readOnly) input.readOnly = true;
    if (layout.notitle) label.hidden = true;
    const update = () => {
      let nextValue = input.value;
      if (schema.type === 'integer' || schema.type === 'number') {
        nextValue = nextValue === '' ? undefined : Number(nextValue);
        if (schema.type === 'integer' && nextValue !== undefined) nextValue = Math.trunc(nextValue);
      }
      setPath(formModel, path, indices, nextValue);
      commitFormModel();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', () => {
      update();
      if (choices.length) renderForm();
    });

    if (!layout.notitle) wrap.append(label);
    wrap.append(input);
    setHelp(wrap, schema);
    if (layout.flex) wrap.style.flex = layout.flex;
    return wrap;
  }

  function makeArrayItem(schema) {
    if (schema.type === 'object') return {};
    if (schema.default !== undefined) return clone(schema.default);
    if (schema.type === 'boolean') return false;
    return '';
  }

  function renderArrayField(parent, path, schema, indices, layout = {}) {
    const current = getPath(formModel, path, indices);
    if (current !== undefined && !Array.isArray(current)) {
      const note = makeElement('div', 'alert alert-secondary', 'This setting uses a non-array value and is preserved as-is.');
      parent.append(note);
      return;
    }
    const values = Array.isArray(current) ? current : [];

    const list = makeElement('div', 'mb-2');
    values.forEach((value, itemIndex) => {
      const row = makeElement('div', 'd-flex align-items-start gap-2 mb-2');
      const childIndices = [...indices, itemIndex];
      if (schema.items?.type === 'object') {
        const properties = schema.items.properties || {};
        for (const [key, childSchema] of Object.entries(properties)) {
          const child = createControl(childSchema, value?.[key], `${path}[].${key}`, childIndices, { flex: '1 1 50px', placeholder: childSchema.title || key, notitle: true });
          row.append(child);
        }
      } else {
        row.append(createControl(schema.items || { type: 'string' }, value, `${path}[]`, childIndices, { flex: '1 1 50px', notitle: true }));
      }
      const remove = makeElement('button', 'btn btn-outline-danger btn-sm', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        values.splice(itemIndex, 1);
        renderForm();
        commitFormModel();
      });
      row.append(remove);
      list.append(row);
    });
    parent.append(list);

    const add = makeElement('button', 'btn btn-outline-secondary btn-sm', layout.addTitle || 'Add item');
    add.type = 'button';
    add.addEventListener('click', () => {
      values.push(makeArrayItem(schema.items || { type: 'string' }));
      if (!Array.isArray(current)) setPath(formModel, path, indices, values);
      renderForm();
      commitFormModel();
    });
    parent.append(add);
  }

  function renderField(parent, path, indices, layout = {}) {
    const schema = getPropertySchema(path);
    if (!schema || !conditionMatches(schema.condition, indices)) return;
    const value = getPath(formModel, path, indices);

    if (schema.type === 'array') {
      const group = makeElement('fieldset', 'border rounded p-3 mb-3');
      const legend = makeElement('legend', 'fs-6 float-none w-auto px-2', labelFor(schema, path, layout));
      group.append(legend);
      setHelp(group, schema);
      renderArrayField(group, path, schema, indices, layout);
      parent.append(group);
      return;
    }

    if (schema.type === 'object') {
      const group = makeElement('fieldset', 'border rounded p-3 mb-3');
      group.append(makeElement('legend', 'fs-6 float-none w-auto px-2', labelFor(schema, path, layout)));
      setHelp(group, schema);
      for (const [key, childSchema] of Object.entries(schema.properties || {})) {
        renderField(group, `${path}.${key}`, indices, { placeholder: childSchema.title || key });
      }
      parent.append(group);
      return;
    }

    parent.append(createControl(schema, value, path, indices, layout));
  }

  function defaultDevice() {
    const deviceSchema = sourceSchema.schema.properties.devices.items;
    const device = {};
    for (const [key, definition] of Object.entries(deviceSchema.properties || {})) {
      if (definition.default !== undefined) device[key] = clone(definition.default);
    }
    device.topics = {};
    for (const key of topicKeys) device.topics[key] = makeTopicUiValue(undefined, false);
    return device;
  }

  function renderDeviceArray(parent, layout) {
    const devices = getPath(formModel, layout.key, []);
    if (!Array.isArray(devices)) return;

    devices.forEach((device, deviceIndex) => {
      const card = makeElement('section', 'card mb-3');
      const header = makeElement('div', 'card-header d-flex justify-content-between align-items-center');
      const heading = makeElement('h3', 'h5 mb-0', device.name || `Device ${deviceIndex + 1}`);
      header.append(heading);
      const remove = makeElement('button', 'btn btn-outline-danger btn-sm', 'Remove device');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        devices.splice(deviceIndex, 1);
        renderForm();
        commitFormModel();
      });
      header.append(remove);
      card.append(header);
      const body = makeElement('div', 'card-body');
      renderLayoutItems(layout.items, body, [deviceIndex]);
      card.append(body);
      parent.append(card);
    });

    const add = makeElement('button', 'btn btn-primary mb-4', 'Add Device');
    add.type = 'button';
    add.addEventListener('click', () => {
      devices.push(defaultDevice());
      renderForm();
      commitFormModel();
    });
    parent.append(add);
  }

  function renderLayoutArray(parent, layout, indices) {
    const schema = getPropertySchema(layout.key);
    const current = getPath(formModel, layout.key, indices);
    if (layout.key === 'devices') {
      renderDeviceArray(parent, layout);
      return;
    }

    if (current !== undefined && !Array.isArray(current)) {
      return;
    }
    const values = Array.isArray(current) ? current : [];

    const title = layout.title || schema?.title || 'Topics';
    const group = makeElement('fieldset', 'border rounded p-3 mb-3');
    group.append(makeElement('legend', 'fs-6 float-none w-auto px-2', title));
    setHelp(group, schema);
    values.forEach((value, itemIndex) => {
      const row = makeElement('div', 'd-flex align-items-start gap-2 mb-2');
      renderLayoutItems(layout.items, row, [...indices, itemIndex]);
      const remove = makeElement('button', 'btn btn-outline-danger btn-sm', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        values.splice(itemIndex, 1);
        renderForm();
        commitFormModel();
      });
      row.append(remove);
      group.append(row);
    });
    const add = makeElement('button', 'btn btn-outline-secondary btn-sm', 'Add topic');
    add.type = 'button';
    add.addEventListener('click', () => {
      values.push(makeArrayItem(schema?.items || { type: 'object' }));
      if (!Array.isArray(current)) setPath(formModel, layout.key, indices, values);
      renderForm();
      commitFormModel();
    });
    group.append(add);
    parent.append(group);
  }

  function renderLayoutItem(layout, parent, indices) {
    if (typeof layout === 'string') {
      renderField(parent, layout, indices);
      return;
    }
    if (!layout || typeof layout !== 'object' || !conditionMatches(layout.condition, indices)) return;

    if (layout.type === 'help') {
      const help = makeElement('div', 'alert alert-info');
      help.innerHTML = layout.helpvalue || '';
      parent.append(help);
      return;
    }
    if (layout.type === 'array') {
      renderLayoutArray(parent, layout, indices);
      return;
    }
    if (layout.type === 'fieldset') {
      const fieldset = makeElement('fieldset', 'border rounded p-3 mb-3');
      fieldset.append(makeElement('legend', 'fs-6 float-none w-auto px-2', layout.title || 'Settings'));
      renderLayoutItems(layout.items, fieldset, indices);
      parent.append(fieldset);
      return;
    }
    if (layout.type === 'div') {
      const row = makeElement('div', 'd-flex flex-wrap gap-2');
      renderLayoutItems(layout.items, row, indices);
      parent.append(row);
      return;
    }
    if (layout.key) renderField(parent, layout.key, indices, layout);
  }

  function renderLayoutItems(items, parent, indices) {
    if (Array.isArray(items)) items.forEach((item) => renderLayoutItem(item, parent, indices));
  }

  function renderForm() {
    formRoot.replaceChildren();
    renderLayoutItems(formSchema.layout, formRoot, []);
  }

  function transformTopicProperty(key, definition) {
    return {
      title: definition.title || key,
      description: definition.description,
      condition: definition.condition,
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['topic', 'preserved'] },
        hadValue: { type: 'boolean' },
        originalValue: { type: 'string' },
        topic: { type: 'string', title: 'Topic', condition: { functionBody: topicCondition(key) } },
        useApply: {
          type: 'boolean', title: 'Use custom script to evaluate',
          condition: { functionBody: topicCondition(key) },
        },
        apply: {
          type: 'string', title: 'Apply Script', format: 'textarea',
          condition: { functionBody: applyCondition(key) },
        },
        raw: {
          type: 'string', title: 'Preserved Multi-topic or Object Value (read-only)', format: 'textarea', readOnly: true,
          description: 'This value is preserved without interpreting it as a topic/apply pair.',
          condition: { functionBody: rawCondition(key) },
        },
      },
    };
  }

  function topicCondition(key) {
    return `var device = model.devices && model.devices[arrayIndices[0]]; var topic = device && device.topics && device.topics.${key}; return !topic || topic.mode !== 'preserved';`;
  }

  function applyCondition(key) {
    return `var device = model.devices && model.devices[arrayIndices[0]]; var topic = device && device.topics && device.topics.${key}; return Boolean(topic && topic.mode !== 'preserved' && topic.useApply === true);`;
  }

  function rawCondition(key) {
    return `var device = model.devices && model.devices[arrayIndices[0]]; var topic = device && device.topics && device.topics.${key}; return Boolean(topic && topic.mode === 'preserved');`;
  }

  function transformLayout(layout) {
    if (Array.isArray(layout)) return layout.map(transformLayout);
    if (typeof layout === 'string') {
      const match = layout.match(/^devices\[\]\.topics\.([^.]+)$/);
      if (match && topicKeys.includes(match[1])) {
        const definition = formSchema.schema.properties.devices.items.properties.topics.properties[match[1]];
        return {
          type: 'fieldset', title: definition.title || match[1],
          condition: definition.condition,
          items: [
            `devices[].topics.${match[1]}.topic`,
            `devices[].topics.${match[1]}.useApply`,
            `devices[].topics.${match[1]}.apply`,
            `devices[].topics.${match[1]}.raw`,
          ],
        };
      }
      return layout;
    }
    if (!layout || typeof layout !== 'object') return layout;
    const result = { ...layout };
    if (Array.isArray(result.items)) result.items = result.items.map(transformLayout);
    if (typeof result.key === 'string') result.key = result.key.replaceAll('devices[].devices[].startPub', 'devices[].startPub');
    return result;
  }

  function buildSchema(source) {
    formSchema = clone(source);
    const definitions = formSchema.schema.properties.devices.items.properties.topics.properties;
    topicKeys = Object.keys(definitions);
    for (const key of topicKeys) definitions[key] = transformTopicProperty(key, definitions[key]);
    formSchema.layout = transformLayout(formSchema.layout);
  }

  function updateConfig() {
    const nextConfig = fromFormModel(formModel);
    platformConfig = nextConfig;
    const index = pluginConfigs.findIndex(isPlatformConfig);
    if (index === -1) pluginConfigs = [...pluginConfigs, nextConfig];
    else pluginConfigs = pluginConfigs.map((item, itemIndex) => itemIndex === index ? nextConfig : item);

    const revision = ++updateRevision;
    host.disableSaveButton?.();
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      updateQueue = updateQueue
        .then(() => host.updatePluginConfig(clone(pluginConfigs)))
        .catch((error) => {
          console.error('Could not update MQTT-Thing+ configuration:', error);
          host.toast?.error?.(error.message || 'Could not update plugin configuration');
        })
        .finally(() => {
          if (revision === updateRevision) host.enableSaveButton?.();
        });
    }, 150);
  }

  function commitFormModel() {
    updateConfig();
  }

  function renderRoot() {
    renderForm();
    status.textContent = 'Changes are held in the Homebridge settings form until you press Save.';
  }

  async function start() {
    if (!host) {
      status.textContent = 'Open this page in Homebridge Config UI to edit plugin settings.';
      return;
    }
    try {
      const [configs, schema] = await Promise.all([host.getPluginConfig(), host.getPluginConfigSchema()]);
      pluginConfigs = Array.isArray(configs) ? configs : [];
      platformConfig = pluginConfigs.find(isPlatformConfig) || { platform: platformName, name: platformName, devices: [] };
      sourceSchema = schema;
      buildSchema(sourceSchema);
      formModel = toFormModel(platformConfig);
      renderRoot();
    } catch (error) {
      console.error('Could not load MQTT-Thing+ settings:', error);
      status.textContent = `Could not load plugin settings: ${error.message}`;
      host.toast?.error?.(error.message || 'Could not load plugin settings');
    }
  }

  host?.addEventListener('ready', start);
})();
