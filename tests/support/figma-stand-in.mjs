// A small in-memory stand-in for the Figma plugin API: enough of it to run the message
// handlers in code.ts under Node and read back what they did to the layer tree.
//
// It models layers, parents, child order and the properties the tests assert on. It does not
// model rendering, auto layout, fonts or constraints, so a passing test here says the plugin
// asked Figma for the right thing, not that Figma drew it.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../..', import.meta.url));

// code.ts is compiled once per test process, straight from the source, so the tests never run
// against a stale code.js.
let compiledPlugin = null;
const compilePlugin = () => {
  if (compiledPlugin === null) {
    const source = fs.readFileSync(path.join(root, 'code.ts'), 'utf8');
    compiledPlugin = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2017 }
    }).outputText;
  }
  return compiledPlugin;
};

export function createWorld({ editorType = 'figma', storage = {} } = {}) {
  let nextId = 100;
  const byId = new Map();
  const posted = [];
  const missing = new Set();
  // Font families that fail to load, as a font missing from the user's machine does.
  const unavailableFonts = new Set();
  // Pass a Map to let several worlds share one clientStorage, as plugin windows in two files do.
  const stored = storage instanceof Map ? storage : new Map(Object.entries(storage));
  const MIXED = Symbol('figma.mixed');
  let page = null;

  class Layer {
    constructor(type, name) {
      this.id = `${nextId++}:1`;
      this.type = type;
      this.name = name || type;
      this.removed = false;
      this.visible = true;
      this.locked = false;
      this.opacity = 1;
      this.x = 0;
      this.y = 0;
      this.width = 100;
      this.height = 100;
      this.rotation = 0;
      this.parent = null;
      this.pluginData = {};
      this.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true }];
      this.strokes = [];
      this.effects = [];
      this.strokeWeight = 1;
      this.layoutPositioning = 'AUTO';
      this.constraints = { horizontal: 'MIN', vertical: 'MIN' };
      this.exportSettings = [];
      this.reactions = [];
      this.absoluteTransform = [[1, 0, 0], [0, 1, 0]];
      this.relativeTransform = [[1, 0, 0], [0, 1, 0]];
      byId.set(this.id, this);
    }
    get absoluteBoundingBox() { return { x: this.x, y: this.y, width: this.width, height: this.height }; }
    get absoluteRenderBounds() { return this.absoluteBoundingBox; }
    remove() {
      if (this.parent) {
        this.parent.children = this.parent.children.filter((child) => child !== this);
        if (this.parent.selection) this.parent.selection = this.parent.selection.filter((child) => child !== this);
      }
      this.parent = null;
      this.removed = true;
    }
    getPluginData(key) { return this.pluginData[key] || ''; }
    setPluginData(key, value) { this.pluginData[key] = value; }
    getPluginDataKeys() { return Object.keys(this.pluginData); }
    getSharedPluginData() { return ''; }
    setSharedPluginData() {}
    getSharedPluginDataKeys() { return []; }
    resize(width, height) {
      if (!(width >= 0.01) || !(height >= 0.01)) throw new Error('in resize: Expected a size of at least 0.01');
      this.width = width;
      this.height = height;
    }
    resizeWithoutConstraints(width, height) { this.resize(width, height); }
    rescale() {}
    // Like Figma, a clone starts out on the page until it is placed somewhere.
    clone() {
      const copy = new this.constructor(this.type, this.name);
      copy.fills = this.fills === undefined ? undefined : JSON.parse(JSON.stringify(this.fills));
      copy.width = this.width;
      copy.height = this.height;
      page.appendChild(copy);
      return copy;
    }
    async exportAsync() { return new Uint8Array(); }
    setRelaunchData() {}
    getRelaunchData() { return {}; }
  }

  class Container extends Layer {
    constructor(type, name) {
      super(type, name);
      this.children = [];
      this.layoutMode = 'NONE';
      this.clipsContent = true;
      this.paddingLeft = this.paddingRight = this.paddingTop = this.paddingBottom = 0;
      this.itemSpacing = 0;
      if (type === 'GROUP' || type === 'PAGE') delete this.fills;
    }
    detach(child) {
      if (child.parent) child.parent.children = child.parent.children.filter((other) => other !== child);
    }
    appendChild(child) {
      this.detach(child);
      child.parent = this;
      this.children.push(child);
    }
    insertChild(index, child) {
      this.detach(child);
      child.parent = this;
      this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, child);
    }
    findAll(test) {
      const found = [];
      const walk = (node) => (node.children || []).forEach((child) => {
        if (!test || test(child)) found.push(child);
        walk(child);
      });
      walk(this);
      return found;
    }
    findOne(test) { return this.findAll(test)[0] || null; }
    findChildren(test) { return this.children.filter(test || (() => true)); }
    findChild(test) { return this.children.find(test) || null; }
    findAllWithCriteria(criteria) { return this.findAll((node) => (criteria.types || []).includes(node.type)); }
  }

  class Text extends Layer {
    constructor(type, name) {
      super(type, name);
      this.characters = '';
      this.fontName = { family: 'Inter', style: 'Regular' };
      this.fontSize = 12;
      this.textStyleId = '';
      this.hyperlinks = [];
      this.rangeFills = [];
    }
    getRangeFontName() { return this.fontName; }
    getRangeFontSize() { return this.fontSize; }
    getRangeFills() { return this.fills; }
    getRangeAllFontNames() { return [this.fontName]; }
    // A test that needs styled runs sets `styledSegments` on the layer.
    getStyledTextSegments() { return this.styledSegments || []; }
    getRangeHyperlink() { return null; }
    setRangeHyperlink(start, end, target) { this.hyperlinks.push({ start, end, target }); }
    setRangeFills(start, end, paints) { this.rangeFills.push({ start, end, paints }); }
  }

  // Figma refuses to put a layer inside an instance.
  class Instance extends Container {
    constructor(mainComponent) {
      super('INSTANCE', mainComponent.name);
      this.mainComponent = mainComponent;
      this.componentProperties = {};
    }
    async getMainComponentAsync() { return this.mainComponent; }
    setProperties(properties) { Object.assign(this.componentProperties, properties); }
    appendChild() { throw new Error('in appendChild: Cannot move node. New parent is an instance or is inside of an instance'); }
    insertChild() { throw new Error('in insertChild: Cannot move node. New parent is an instance or is inside of an instance'); }
  }

  class Component extends Container {
    constructor(type, name) {
      super(type, name);
      this.componentPropertyDefinitions = {};
    }
    createInstance() {
      const instance = new Instance(this);
      page.appendChild(instance);
      return instance;
    }
  }

  page = new Container('PAGE', 'Page 1');
  page.selection = [];
  page.backgrounds = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  page.loadAsync = async () => {};

  const create = (type, LayerClass = Layer) => () => {
    const node = new LayerClass(type);
    page.appendChild(node);
    return node;
  };

  // group, flatten and the boolean operations share one shape: the given layers leave their
  // parents and one new layer takes a place in `parent`. `index` is read as a position among the
  // children that remain, which is how the plugin computes it.
  const combine = (type, name, LayerClass, keepChildren) => (nodes, parent = page, index) => {
    if (!nodes.length) throw new Error(`in ${name}: Expected at least one node`);
    const result = new LayerClass(type, name);
    nodes.forEach((node) => node.parent && node.parent.detach(node));
    if (typeof index === 'number') parent.insertChild(index, result);
    else parent.appendChild(result);
    nodes.forEach((node) => {
      if (keepChildren) {
        node.parent = result;
        result.children.push(node);
      } else {
        node.parent = null;
        node.removed = true;
      }
    });
    return result;
  };

  const emptyList = async () => [];
  const api = {
    mixed: MIXED,
    editorType,
    currentPage: page,
    root: {
      type: 'DOCUMENT', id: '0:0', name: 'Document', children: [page],
      getPluginData: () => '', setPluginData() {}, findAll: () => [],
      getSharedPluginData: () => '', setSharedPluginData() {}
    },
    command: '',
    pluginId: 'test-plugin',
    fileKey: 'test-file',
    currentUser: { id: 'user', name: 'Tester', photoUrl: null },
    activeUsers: [],
    showUI() {},
    ui: { postMessage(message) { posted.push(message); }, onmessage: null, resize() {}, show() {}, hide() {}, close() {}, on() {}, off() {} },
    on() {}, once() {}, off() {},
    notify() { return { cancel() {} }; },
    commitUndo() {}, triggerUndo() {},
    saveVersionHistoryAsync: async () => {},
    clientStorage: {
      getAsync: async (key) => stored.get(key),
      setAsync: async (key, value) => { stored.set(key, value); },
      deleteAsync: async (key) => { stored.delete(key); },
      keysAsync: async () => [...stored.keys()]
    },
    viewport: { center: { x: 0, y: 0 }, zoom: 1, bounds: { x: -500, y: -500, width: 1000, height: 1000 }, scrollAndZoomIntoView() {} },
    getNodeByIdAsync: async (id) => {
      const node = byId.get(id);
      return node && !node.removed ? node : null;
    },
    setCurrentPageAsync: async () => {},
    loadAllPagesAsync: async () => {},
    loadFontAsync: async (font) => {
      if (unavailableFonts.has(font && font.family)) throw new Error(`The font "${font.family} ${font.style}" could not be loaded`);
    },
    listAvailableFontsAsync: emptyList,
    createFrame: create('FRAME', Container),
    createComponent: create('COMPONENT', Component),
    createSection: create('SECTION', Container),
    createRectangle: create('RECTANGLE'),
    createEllipse: create('ELLIPSE'),
    createLine: create('LINE'),
    createPolygon: create('POLYGON'),
    createStar: create('STAR'),
    createVector: create('VECTOR'),
    createText: create('TEXT', Text),
    createSticky: create('STICKY'),
    createShapeWithText: create('SHAPE_WITH_TEXT'),
    createConnector: create('CONNECTOR'),
    createNodeFromSvg: create('FRAME', Container),
    group: combine('GROUP', 'Group', Container, true),
    union: combine('BOOLEAN_OPERATION', 'Union', Container, true),
    subtract: combine('BOOLEAN_OPERATION', 'Subtract', Container, true),
    intersect: combine('BOOLEAN_OPERATION', 'Intersect', Container, true),
    exclude: combine('BOOLEAN_OPERATION', 'Exclude', Container, true),
    flatten: combine('VECTOR', 'Vector', Layer, false),
    // The children take the group's place in the layer order.
    ungroup(group) {
      const parent = group.parent;
      const at = parent.children.indexOf(group);
      const children = [...group.children];
      children.forEach((child, offset) => parent.insertChild(at + offset, child));
      group.remove();
      return children;
    },
    getLocalPaintStylesAsync: emptyList,
    getLocalTextStylesAsync: emptyList,
    getLocalEffectStylesAsync: emptyList,
    getLocalGridStylesAsync: emptyList,
    getStyleByIdAsync: async () => null,
    variables: {
      getLocalVariablesAsync: emptyList,
      getLocalVariableCollectionsAsync: emptyList,
      getVariableByIdAsync: async () => null,
      getVariableCollectionByIdAsync: async () => null
    },
    teamLibrary: {
      getAvailableLibraryVariableCollectionsAsync: emptyList,
      getVariablesInLibraryCollectionAsync: emptyList
    },
    util: {
      rgb: () => ({ r: 0, g: 0, b: 0 }),
      rgba: () => ({ r: 0, g: 0, b: 0, a: 1 }),
      solidPaint: () => ({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } })
    },
    base64Decode: () => new Uint8Array(),
    base64Encode: () => '',
    createImage: () => ({ hash: 'hash', getSizeAsync: async () => ({ width: 1, height: 1 }) })
  };

  // Anything the plugin asks for that is not modelled reads as undefined, and is recorded so a
  // test can tell "the plugin did nothing" from "the stand-in has no such method".
  const figma = new Proxy(api, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'string') missing.add(key);
      return undefined;
    }
  });

  const silent = () => {};
  const context = vm.createContext({
    figma,
    __html__: '<html></html>',
    console: { log: silent, warn: silent, error: silent, info: silent, debug: silent },
    setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async () => { throw new Error('The stand-in has no network'); },
    TextEncoder, TextDecoder, Uint8Array, Promise
  });
  vm.runInContext(compilePlugin(), context, { filename: 'code.ts' });

  // Send one UI message and return everything the plugin posted back.
  const send = async (message) => {
    posted.length = 0;
    await api.ui.onmessage(message);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return posted.slice();
  };

  // Run agent commands and return the executor's own summary.
  const run = async (commands, extra = {}) => {
    const messages = await send({ type: 'execute-commands', commands, ...extra });
    const result = messages.find((message) => message.type === 'commands-executed');
    if (!result) throw new Error(`No result was posted. Got: ${messages.map((message) => message.type).join(', ')}`);
    return {
      success: result.success,
      failed: result.failed,
      skipped: result.skipped,
      error: result.error ? result.error.message : null
    };
  };

  const select = (...nodes) => { page.selection = nodes; };

  // `plugin` is the script's global scope: the top-level functions of code.ts can be called on it.
  // `posted` is every message the plugin sent since the last `send`; `deliver` hands it a message
  // without waiting or clearing, for tests that need two messages in flight at once.
  const deliver = (message) => api.ui.onmessage(message);
  return { figma: api, page, plugin: context, send, deliver, posted, run, select, missing, stored, unavailableFonts };
}
