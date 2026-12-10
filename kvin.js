/**
 *  @file       kvin.js                A general-purpose library for marshaling and serializing
 *                                      ES objects.  This library is a functional superset of JSON
 *                                      and relies on JSON for speed, adding:
 *                                      - Typed Arrays and ArrayBuffers, in base64
 *                                      - Sparse arrays
 *                                      - Arrays with enumerable properties
 *                                      - Object graphs with cycles
 *                                      - Boxed primitives
 *                                      - Functions (including enumerable properties, global scope)
 *                                      - Regular Expressions
 *                                      - undefined
 *                                      - simple objects made with constructors
 *                                        - objects will re-constructed with no constructor arguments
 *                                          during deserialization
 *                                        - enumerable properties will be copied on after construction
 *                                      - opt-in list of supported constructors (kvin.constructorAllowList)
 *
 *                                      This library is safe to use on user-supplied data.
 *
 *                                      The basic implementation strategy is to marshal to an intermediate
 *                                      format, called a 'prepared object', that can be used to recreate
 *                                      the original object, but can also be serialized with JSON. We
 *                                      track a list objects we have seen and their initial appearance in
 *                                      the object graph.  We rely on the /de-facto/ enumeration order of
 *                                      properties in vanilla objects that has been present in all popular
 *                                      browsers since the dawn of time; namely, that enumeration order is
 *                                      object insertion order.  This could cause bugs with objects with
 *                                      cycles in less-common interpreters, such as Rhino and (especially)
 *                                      the NJS/NGS ES3 platform by Brian Basset.
 *
 *  *note* -    This module free of external dependencies, and can be loaded as either a Node module,
 *              a BravoJS module, or as a script tag in the browser.
 *
 *  *bugs* -    There are known or suspected issues in the following areas:
 *              - Arrays which contain the same object more than once
 *              - Arrays which mix numeric and non-numeric properties, especially if they are objects
 *              - Sparse Arrays
 *
 *  @author     Wes Garland, wes@kingsds.network
 *  @date       June 2018
 *
 */

"use strict";

{/* This prologue allows a CJS2 module's exports to be loaded with eval(readFileSync(filename)) */
  var module;
  let moduleSystemType;
  let realModule = module;

  if (typeof __webpack_require__ !== 'undefined')
    moduleSystemType = 'webpack';
  else if (typeof module !== 'undefined' && typeof module.declare !== 'undefined')
    moduleSystemType = 'cjs2';
  else if (typeof module !== 'undefined' && typeof require === 'function' && typeof exports !== 'undefined' && module.exports === exports)
    moduleSystemType = 'nodejs';
  else if (typeof exports !== 'undefined' && typeof require === 'function')
    moduleSystemType = 'cjs1';
  else
    moduleSystemType = 'none';

  module = Object.assign({}, realModule);

  if (moduleSystemType === 'nodejs' || moduleSystemType === 'webpack' || moduleSystemType === 'cjs1') {
    module.declare = function kvin$$cjs1$$moduleDeclare(deps, factory) {
      factory(null, exports, null);
      module = realModule;
      return exports;
    };
  } else if (moduleSystemType === 'cjs2') {
    module = realModule;
  } else if (moduleSystemType === 'none') {
    module.declare = function kvin$$cjs1$$moduleDeclare(deps, factory) {
      let exports = {};
      factory(null, exports, null);
      module = realModule;

      if (typeof window === 'object')
        window.KVIN = exports;
      if (typeof globalThis === 'object')
        globalThis.KVIN = exports;

      return exports;
    };
  }
/* Now initialize the module by invoking module.declare per CommonJS Modules/2.0-draft8 */

/* eslint-disable indent */ module.declare([], function (require, exports, module) {

/**
 * @constructor to create an alternate KVIN context. This allows us to recogonize instance of
 *              the standard classes from a different JS context or have different tuning parameters.
 * @param ctors list or object of standard constructors
 */
function KVIN(ctors)
{
  // We always need to initialize the standardObjects. It is used for comparisons for primitive types etc
  this.standardObjects = {};
  for (let ctor of KVIN.prototype.ctors) {
    if (!ctor)
      continue;
    this.standardObjects[ctor.name] = ctor;
  }

  this.ctors = [].concat(KVIN.prototype.ctors);

  if (!ctors)
    return;

  if (Array.isArray(ctors))
  {
    for (let ctor of ctors)
    {
      if (!ctor)
        continue;
      this[ctor.name] = ctor
      this.standardObjects[ctor.name] = ctor;
      for (let i=0; i < this.ctors.length; i++)
      {
        if (this.ctors[i] && this.ctors[i].name === ctor.name)
          this.ctors[i] = ctor;
      }
    }
  }
  else
  {
    for (let [ name, ctor ] of Object.entries(ctors))
    {
      if (!ctor)
        continue;
      this.standardObjects[name] = ctor;
      for (let i=0; i < this.ctors.length; i++)
      {
        if (this.ctors[i] && this.ctors[i].name === name)
          this.ctors[i] = ctor;
      }
    }
  }
}
/*
 * Set exports.makeFunctions = true to allow deserializer to make functions.
 * If the deserializer can make functions, it is equivalent to eval() from a
 * security POV.  Otherwise, the deserializer will turn functions into boxed
 * strings containing the function's source code, having a name property that
 * matches the original function.
 */
KVIN.prototype.makeFunctions = false

/* More bytes in a TypedArray than typedArrayPackThreshold will trigger
 * the code to prepare these into strings rather than arrays.
 */
KVIN.prototype.typedArrayPackThreshold = 8

/* Arrays of primitives which are >= the threshold in length are scrutinized
 * for further optimization, e.g. by run-length encoding
 */
KVIN.prototype.scanArrayThreshold = 8


/** Maxmimum number of arguments we can pass to a function in this engine.
 * @todo this needs to be detected at startup based on environment
 */
KVIN.prototype.maxFunArgs = 30000;
/** Maximumum number of times we will repeat a re-match instead of unbounded */
KVIN.prototype.maxReRepeat = 5000;

/* Set abEncoding = true to encode TypedArrays with the ab8 and ab16 encodings (strings of 8- and
 * 16-bit characters) instead of base64. Every encoding is always decoded.
 */
KVIN.prototype.abEncoding = false;

/* Set islEncoding = true, along with abEncoding, to allow the isl8 and isl16 encodings, which leave
 * runs of zeroes out of the ab8 and ab16 encodings.
 */
KVIN.prototype.islEncoding = false;

const littleEndian = (function () {
  let ui16 = new Uint16Array(1)
  let ui8

  ui16[0] = 0xffef
  ui8 = new Uint8Array(ui16.buffer, ui16.byteOffset, ui16.byteLength)

  if (ui8[0] === 0x0ff)
    throw new Error('KVIN: Detected big-endian platform');

  return true
})()

/** Pre-defined constructors, used to compact payload */
KVIN.prototype.ctors = [
  Object,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  RegExp,
  Number,
  String,
  Boolean,
  Array,
  Function,
  Error,
  Promise,
  typeof URL !== 'undefined' ? URL : undefined, /* not part of ES => feature-test */
  Date,
  Set,
  ArrayBuffer,
];

KVIN.prototype.userCtors = {}; /**< name: implementation for user-defined constructors that are not props of global */

/** Take a 'prepared object' (which can be represented by JSON) and turn it
 *  into an object which resembles the object it was created from.
 *
 *  @param      seen            An array objects we have already seen in this
 *                              object graph; used to track cycles.
 *  @param      po              A prepared object representing a value or a primitive
 *  @param      position        A string respresenting our position within
 *                              the graph. Used only for error messages.
 *  @returns    the value encoded by po
 *
 *  @note   Things which prepare does not put in the seen list: numbers, bigints, undefined and anything
 *          which isPrimitiveLike()
 */
KVIN.prototype.unprepare = function unprepare (seen, po, position) {
  switch (typeof po) {
    case 'boolean':
    case 'number':
    case 'string':
      return po;
  }
  if (po.hasOwnProperty('ctr')) {
    switch (typeof po.ctr) {
    case 'string':
      if (!po.ctr.match(/^[A-Za-z_0-9$][A-Za-z_0-9$]*$/))
        throw new Error('Invalid constructor name: ' + po.ctr)
      /* names are resolved, and checked, in resolveNamedConstructor, below */
      break
    case 'number':
      if (!(po.ctr >= 0 && po.ctr < this.ctors.length)) {
        throw new Error('Invalid constructor number: ' + po.ctr)
      }
      break
    default:
      throw new Error('Invalid constructor label type ' + typeof po.ctr)
    }
  }
  if (po.hasOwnProperty('raw')) {
    if (typeof po.raw === 'object' && po.raw !== null && !Array.isArray(po.raw))
    {
      if (!po.used)
        po.used = true;
      else
        return JSON.parse(JSON.stringify(po.raw));
      return defineOwnProperties(new this.standardObjects.Object(), po.raw);
    }
    return po.raw;
  }
  if (po.hasOwnProperty('ptv')) {
    return po.ptv; /* deprecated: only created by v3-6 */
  }
  if (po.hasOwnProperty('number')) {
    return unprepare$number(po.number);
  }
  if (po.hasOwnProperty('bigint')) {
    return unprepare$bigint(po.bigint);
  }
  if (po.hasOwnProperty('fnName')) {
    return this.unprepare$function(seen, po, position)
  }
  if (po.hasOwnProperty('mapKeys') || po.hasOwnProperty('mapVals')) {
    return this.unprepare$Map(seen, po, position)
  }
  if (po.hasOwnProperty('b64')) {
    return this.unprepare$ArrayBufferB64(seen, po, position)
  }
  if (po.hasOwnProperty('ab16') || po.hasOwnProperty('isl16')) {
    return this.unprepare$ArrayBuffer16(seen, po, position)
  }
  if (po.hasOwnProperty('ab8') || po.hasOwnProperty('isl8')) {
    return this.unprepare$ArrayBuffer8(seen, po, position)
  }
  if (po.hasOwnProperty('arr')) {
    return this.unprepare$Array(seen, po, position)
  }
  if (po.hasOwnProperty('ctr')) {
    return this.unprepare$object(seen, po, position)
  }
  if (po.hasOwnProperty('set'))
    return this.unprepare$Set(seen, po, position);
  if (po.hasOwnProperty('json')) {
    return JSON.parse(po.json)
  }
  if (po.hasOwnProperty('undefined')) {
    return undefined
  }
  if (po.hasOwnProperty('symbol'))
    return unprepare$symbol(seen, po);
  if (po.hasOwnProperty('resolve'))
    return this.unprepare$Promise(seen, po, 'resolve', position);
  if (po.hasOwnProperty('reject'))
    return this.unprepare$Promise(seen, po, 'reject', position);

  if (po.hasOwnProperty('seen')) {
    if (!seen.hasOwnProperty(po.seen)) {
      throw new Error('Seen-list corruption detected at index ' + po.seen)
    }
    return seen[po.seen]
  }

  /* KVIN 1.2.18 and older can bury marshaled objects inside marshaled objects. */
  if (po.hasOwnProperty('_serializeVerId'))
  {
    seen.push(po);
    return this.unmarshal(po);
  }

  throw new TypeError('Invalid preparation formula at ' + position)
}

/** Set a property of an object being unprepared. A property named __proto__ becomes an own data
 *  property, as it is in JSON, rather than replacing the object's prototype.
 */
function defineOwnProperty(o, prop, value)
{
  if (prop === '__proto__')
    Object.defineProperty(o, prop, { value, writable: true, enumerable: true, configurable: true });
  else
    o[prop] = value;
}

/** Copy the own enumerable properties of source to o with defineOwnProperty; returns o */
function defineOwnProperties(o, source)
{
  for (let prop of Object.keys(source))
    defineOwnProperty(o, prop, source[prop]);
  return o;
}

/** Names of standard constructors, besides the standard classes, that a prepared object may name */
KVIN.prototype.builtinCtorNames = [
  'AggregateError', 'ArrayBuffer', 'BigInt64Array', 'BigUint64Array', 'DataView', 'EvalError',
  'Float16Array', 'Map', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'Buffer', /* Node.js */
];

/* The builtins in builtinCtorNames, referenced by name rather than through globalThis: an embedding
 * may run KVIN with a globalThis which is not the engine's global object, such as dcp-client's
 * bundle scope in Node.js, which has no DataView or Buffer.
 */
const builtinCtors = {
  AggregateError: typeof AggregateError !== 'undefined' ? AggregateError : undefined,
  ArrayBuffer:    typeof ArrayBuffer    !== 'undefined' ? ArrayBuffer    : undefined,
  BigInt64Array:  typeof BigInt64Array  !== 'undefined' ? BigInt64Array  : undefined,
  BigUint64Array: typeof BigUint64Array !== 'undefined' ? BigUint64Array : undefined,
  DataView:       typeof DataView       !== 'undefined' ? DataView       : undefined,
  EvalError:      typeof EvalError      !== 'undefined' ? EvalError      : undefined,
  Float16Array:   typeof Float16Array   !== 'undefined' ? Float16Array   : undefined,
  Map:            typeof Map            !== 'undefined' ? Map            : undefined,
  RangeError:     typeof RangeError     !== 'undefined' ? RangeError     : undefined,
  ReferenceError: typeof ReferenceError !== 'undefined' ? ReferenceError : undefined,
  SyntaxError:    typeof SyntaxError    !== 'undefined' ? SyntaxError    : undefined,
  TypeError:      typeof TypeError      !== 'undefined' ? TypeError      : undefined,
  URIError:       typeof URIError       !== 'undefined' ? URIError       : undefined,
  Buffer:         typeof Buffer         !== 'undefined' ? Buffer         : undefined,
};

/** The global named name: a builtin from builtinCtors, otherwise a property of globalThis */
function globalNamed(name) {
  if (builtinCtors.hasOwnProperty(name) && builtinCtors[name])
    return builtinCtors[name];
  return typeof globalThis !== 'undefined' ? globalThis[name] : undefined;
}

/** Resolve a constructor named by a string in a prepared object.
 *
 *  Looks the name up in userCtors, then the standard classes, then the globals named in
 *  constructorAllowlist, or in builtinCtorNames when there is no allowlist; any other name is
 *  rejected. It never calls eval, and
 *  never resolves Function unless makeFunctions is set, because constructing Function from a
 *  prepared object is equivalent to eval.
 */
KVIN.prototype.resolveNamedConstructor = function resolveNamedConstructor (name)
{
  if (typeof name !== 'string' || !name.match(/^[A-Za-z_$][A-Za-z_0-9$]*$/))
    throw new Error('Invalid constructor name: ' + name);

  if (this.userCtors.hasOwnProperty(name))
    return this.userCtors[name];

  if (name === 'Function' && !this.makeFunctions)
    throw new Error('Cannot construct Function without makeFunctions');

  if (this.standardObjects.hasOwnProperty(name))
    return this.standardObjects[name];

  if (this.constructorAllowlist)
  {
    if (this.constructorAllowlist.indexOf(name) === -1)
      throw new Error('Allowlist does not include constructor ' + name);
  }
  else if (this.builtinCtorNames.indexOf(name) === -1)
    throw new Error('Unknown constructor ' + name);

  const ctor = globalNamed(name);
  if (typeof ctor !== 'function')
    throw new Error('Unknown constructor ' + name);
  return ctor;
}

KVIN.prototype.unprepare$object = function unprepare$object (seen, po, position) {
  let o
  let constructor;

  function construct(thisCtor, args)
  {
    function fun()
    {
      return thisCtor.apply(this, args);
    }
    fun.prototype = thisCtor.prototype;
    return new fun();
  }

  if (typeof po.ctr === 'string' && !po.ctr.match(/^[1-9][0-9]*$/)) {
    constructor = this.resolveNamedConstructor(po.ctr);
  } else {
    constructor = this.ctors[po.ctr]
  }
  if (constructor === this.standardObjects.Function && !this.makeFunctions)
    throw new Error('Cannot construct Function without makeFunctions')

  if (po.hasOwnProperty('args'))
    o = construct(constructor, po.args);
  else if (po.hasOwnProperty('arg'))
    o = new constructor(po.arg);
  else
    o = new constructor(); // eslint-disable-line

  if (po.ctr === 'Error')
  {
    delete o.stack;
    delete o.lineNumber;
    delete o.fileName;
  }

  seen.push(o)

  if (po.hasOwnProperty('ps')) {
    for (let prop in po.ps) {
      if (po.ps.hasOwnProperty(prop)) {
        defineOwnProperty(o, prop, this.unprepare(seen, po.ps[prop], position + '.' + prop))
      }
    }
  }

  return o
}

KVIN.prototype.unprepare$function = function unprepare$function (seen, po, position) {
  let obj, fn
  let fnName = po.fnName

  /* A function is basically a callable object */
  po.ctr = this.ctors.indexOf(Object)
  delete po.fnName
  const seenIndex = seen.length
  obj = this.unprepare(seen, po, position)

  if (!this.makeFunctions) {
    obj.name = fnName
    return obj
  }

  fn = (new Function('return ' + po.arg))()  // eslint-disable-line
  seen[seenIndex] = fn
  if (po.hasOwnProperty('ps')) {
    for (let prop in po.ps) {
      fn[prop] = obj[prop]
    }
  }

  return fn
}

KVIN.prototype.unprepare$Map = function unprepare$Map (seen, po, position) {

  let m = new Map();

  seen.push(m)

  let mapKeyArr = this.unprepare$Array(seen, po.mapKeys, position);
  let mapValArr = this.unprepare$Array(seen, po.mapVals, position);

  for (let i = 0; i < mapKeyArr.length; i++)
  {
    m.set(mapKeyArr[i], mapValArr[i]);
  }

  if (po.hasOwnProperty('ps')) {
    for (let prop in po.ps) {
      if (po.ps.hasOwnProperty(prop)) {
        m[prop] = this.unprepare(seen, po.ps[prop], position + '.' + prop)
      }
    }
  }

  return m;
}

function unprepare$symbol(seen, po)
{
  const symbol = Symbol(po.symbol === null ? undefined : po.symbol);
  seen.push(symbol);
  return symbol;
}

/* Promise resolutions/rejections are prepared after settling when using marshalAsync, then
 * synthesized during unmarshal.
 *
 * @param {Array}   seen       list of previously-seen values
 * @param {Object}  po         a prepared object with the 'how' property holding a prepared object which
 *                             represents the promise outcome
 * @param {string}  how        the type of outcome, 'resolve' or 'reject'
 * @param {string}  position   see unprepare()
 * @returns a settled {Promise}
 */
KVIN.prototype.unprepare$Promise = function unprepare$Promise(seen, po, how, position)
{
  var pr = {};
  pr.promise = new Promise((resolve, reject) => {
    pr.resolve = resolve;
    pr.reject  = reject;
  });
  seen.push(pr.promise);

  /* The outcome was prepared after the rest of its graph, against a copy of the finished seen list,
   * so it can only be unprepared once this graph is done; see prepare$Promise. */
  const settle = () => pr[how](this.unprepare$settled(seen, po[how], position + '.' + how));
  if (seen.pending)
    seen.pending.push(settle);
  else
    settle();
  return pr.promise;
}

/**
 * Unprepare a promise outcome against a copy of the seen list of the graph which contained the
 * promise, then settle any promises found in the outcome itself.
 */
KVIN.prototype.unprepare$settled = function unprepare$settled(seen, po, position)
{
  const scope = seen.slice();
  scope.pending = [];
  const value = this.unprepare(scope, po, position);
  settlePending(scope);
  return value;
}

function settlePending(seen)
{
  while (seen.pending.length)
    seen.pending.shift()();
}

function unprepare$bigint(arg) {
  return BigInt(arg);
}

function unprepare$number(arg) {
  return parseFloat(arg);
}

/**
 * arr:[] - Array of primitives of prepared objects
 * lst:N - repeat last element N times
 * ps:[] - property list
 *
 * @param seenAs  the value to record in the seen list in place of the array, for containers
 *                which are prepared as arrays
 */
KVIN.prototype.unprepare$Array = function unprepare$Array (seen, po, position, seenAs) {
  let a = []
  let last

  seen.push(seenAs || a)

  for (let i = 0; i < po.arr.length; i++) {
    if (typeof po.arr[i] === 'object') {
      if (po.arr[i].lst) {
        for (let j = 0; j < po.arr[i].lst; j++) {
          a.push(this.unprepare(seen, last, position + '.' + (i + j)))
        }
        continue
      }
      a.push(this.unprepare(seen, po.arr[i], position + '.' + i))
      last = po.arr[i]
    } else {
      a.push(po.arr[i])
      last = prepare$primitive(a[a.length-1], 'unprepare$Array')
    }
  }

  if (po.hasOwnProperty('isl')) {
    for (let prop in po.isl) {
      let island = po.isl[prop]
      let els = Array.isArray(island.arr) ? island.arr : this.unprepare$Array(seen, island.arr, [ position, 'isl', prop ].join('.'))

      if (els.length - 3 <= (this.stackLimit || this.maxFunArgs)) {
        if (els.length && (a.length < island['@'] + els.length)) {
          a.length = island['@'] + els.length
        }
        a.splice.apply(a, [island['@'], els.length].concat(els))
      } else {
        for (let i=0; i < els.length; i++) {
          a[i + +island['@']] = els[i]
        }
      }
    }
  }

  if (po.hasOwnProperty('ps')) {
    for (let prop in po.ps) {
      if (typeof po.ps[prop] === 'object') {
        a[prop] = this.unprepare(seen, po.ps[prop], position + '.' + prop)
      } else {
        a[prop] = po.ps[prop]
      }
    }
  }

  if (po.len) {
    a.length = po.len
  }

  return a
}

/** The ab8 (array buffer 8 bit) encoding encodes TypedArrays and related types by
 *  converting them to Latin-1 strings full of binary data in 8-bit words.
 *
 *  The isl8 (islands) encoding is almost the same, except that it encodes only
 *  sequences of mostly-non-zero sections of the string.
 */
KVIN.prototype.unprepare$ArrayBuffer8 = function unprepare$ArrayBuffer8 (seen, po, _position)
{
  let i8
  let bytes
  let constructor;

  if (typeof po.ctr === 'string' && !po.ctr.match(/^[1-9][0-9]*$/)) {
    constructor = this.resolveNamedConstructor(po.ctr);
  } else {
    constructor = this.ctors[po.ctr]
  }

  if (po.hasOwnProperty('ab8')) {
    bytes = po.ab8.length
  } else {
    bytes = po.len
  }
  i8 = new Int8Array(bytes)
  if (po.hasOwnProperty('ab8')) {
    for (let i = 0; i < po.ab8.length; i++) {
      i8[i] = po.ab8.charCodeAt(i)
    }
  } else {
    for (let j = 0; j < po.isl8.length; j++) {
      for (let i = 0; i < po.isl8[j][0].length; i++) {
        i8[po.isl8[j]['@'] + i] = po.isl8[j][0].charCodeAt(i)
      }
    }
  }
  let o = this.fromBytes(constructor, new Uint8Array(i8.buffer, i8.byteOffset, i8.byteLength))

  seen.push(o)
  return o;
}

/** The b64 encoding encodes TypedArrays and related types by converting their bytes to base64. */
KVIN.prototype.unprepare$ArrayBufferB64 = function unprepare$ArrayBufferB64 (seen, po, _position)
{
  let constructor;

  if (typeof po.ctr === 'string' && !po.ctr.match(/^[1-9][0-9]*$/)) {
    constructor = this.resolveNamedConstructor(po.ctr);
  } else {
    constructor = this.ctors[po.ctr]
  }

  let o = this.fromBytes(constructor, this.decodeBase64(po.b64))

  seen.push(o)
  return o;
}

/** Make an ArrayBuffer, Buffer, DataView or TypedArray whose contents are the bytes in ui8.
 *  @param      constructor     the constructor of the value to make
 *  @param      ui8             a Uint8Array; the value made may share its ArrayBuffer
 */
KVIN.prototype.fromBytes = function fromBytes (constructor, ui8) {
  if (constructor === builtinCtors.ArrayBuffer) {
    if (ui8.byteOffset === 0 && ui8.byteLength === ui8.buffer.byteLength)
      return ui8.buffer
    return ui8.buffer.slice(ui8.byteOffset, ui8.byteOffset + ui8.byteLength)
  }

  if (constructor === this.standardObjects.ArrayBuffer) {
    const ab = new constructor(ui8.byteLength) // eslint-disable-line
    new Uint8Array(ab).set(ui8)
    return ab
  }

  if (constructor && constructor === builtinCtors.Buffer) {
    /* work around nodejs deprecation warning */
    return Buffer.from(ui8.buffer, ui8.byteOffset, ui8.byteLength)
  }

  if (constructor.BYTES_PER_ELEMENT) {
    const length = ui8.byteLength / constructor.BYTES_PER_ELEMENT
    return new constructor(ui8.buffer, ui8.byteOffset, length) // eslint-disable-line
  }

  return new constructor(ui8.buffer, ui8.byteOffset, ui8.byteLength) // eslint-disable-line
}

/** The ab16 (array buffer 16 bit) encoding encodes TypedArrays and related types by
 *  converting them to strings full of binary data in 16-bit words. Buffers
 *  with an odd number of bytes encode an extra byte 'eb' at the end by itself.
 *
 *  The isl16 (islands) encoding is almost the same, except that it encodes only
 *  sequences of mostly-non-zero sections of the string.
 */
KVIN.prototype.unprepare$ArrayBuffer16 = function unprepare$ArrayBuffer16 (seen, po, _position)
{
  let i16, i8, words
  let bytes
  let constructor;

  if (typeof po.ctr === 'string' && !po.ctr.match(/^[1-9][0-9]*$/)) {
    constructor = this.resolveNamedConstructor(po.ctr);
  } else {
    constructor = this.ctors[po.ctr]
  }

  if (po.hasOwnProperty('ab16')) {
    bytes = po.ab16.length * 2
    if (po.hasOwnProperty('eb')) {
      bytes++
    }
  } else {
    bytes = po.len
  }

  words = Math.floor(bytes / 2) + (bytes % 2)
  i16 = new Int16Array(words)
  if (po.hasOwnProperty('ab16')) {
    for (let i = 0; i < po.ab16.length; i++) {
      i16[i] = po.ab16.charCodeAt(i)
    }
  } else {
    for (let j = 0; j < po.isl16.length; j++) {
      for (let i = 0; i < po.isl16[j][0].length; i++) {
        i16[po.isl16[j]['@'] + i] = po.isl16[j][0].charCodeAt(i)
      }
    }
  }
  i8 = new Int8Array(i16.buffer, i16.byteOffset, bytes)
  if (po.hasOwnProperty('eb')) {
    i8[i8.byteLength - 1] = po.eb
  }

  if (!littleEndian) {
    for (let i = 0; i < i8.length; i += 2) {
      i8[(i * 2) + 0] = i8[(i * 2) + 0] ^ i8[(i * 2) + 1]
      i8[(i * 2) + 1] = i8[(i * 2) + 1] ^ i8[(i * 2) + 0]
      i8[(i * 2) + 0] = i8[(i * 2) + 0] ^ i8[(i * 2) + 1]
    }
  }
  let o = this.fromBytes(constructor, new Uint8Array(i8.buffer, i8.byteOffset, i8.byteLength))
  seen.push(o)
  return o
}

/* Primitives and primitive-like objects do not have any special
 * marshaling requirements -- specifically, we don't need to
 * iterate over their properties in order to serialize them; we
 * can let JSON.stringify() do any heavy lifting.
 */
KVIN.prototype.isPrimitiveLike = function isPrimitiveLike (o, seen) {
  if (o === null || typeof o === 'string' || typeof o === 'boolean')
    return true;

  if (typeof o === 'number')
    return Number.isFinite(o);

  /* Code below here is disabled because the raw: representation does not make the seen: list, which in
   * turn causes the object graph to be incorrect if the object is use more than once. 
   */
  return false;

  if (typeof o !== 'object')
    return false;

  if (o.constructor === this.standardObjects.Object && Object.keys(o).length === 0)
    return true;

  if (o.constructor === this.standardObjects.Array && o.length === 0 && Object.keys(o).length === 0)
    return true;

  if (o.constructor !== this.standardObjects.Object && o.constructor !== this.standardObjects.Array)
    return false;

  if (Array.isArray(o)) {
    if (Object.keys(o).length !== o.length) {
      return false /* sparse array or named props */
    }
  }

  seen = seen.concat(o);
  for (let prop in o) {
    if (!o.hasOwnProperty(prop))
      return false;
    if (seen.indexOf(o[prop]) !== -1)
      return false;
    if (!this.isPrimitiveLike(o[prop], seen))
      return false;
  }

  return true
}

/**
 * Serialize an instance of Error, preserving standard-ish non-enumerable properties
 */
KVIN.prototype.prepare$Error = function prepare$Error(seen, o, where)
{
  let ret = {
    ctr: 'Error',
    ps: {},
    arg: o.message
  };

  /* prepare already put o in the seen list; preparing each property once, in ps key order, keeps the
   * seen list in step with unprepare$object */
  const props = new Set();
  for (let prop of ['code', 'stack', 'lineNumber', 'fileName', 'columnNumber'])
    if (o.hasOwnProperty(prop))
      props.add(prop);
  for (let prop in o)
    if (o.hasOwnProperty(prop))
      props.add(prop);
  if (o.hasOwnProperty('cause'))
    props.add('cause');

  for (let prop of props)
    ret.ps[prop] = this.prepare(seen, o[prop], where + '.' + prop);

  return ret;
}

/** Take an arbitrary object and turn it into a 'prepared object'.
 *  A prepared object can always be represented with JSON.
 *
 *  @param      seen    An array objects we have already seen in this
 *                      object graph; used to track cycles.
 *  @param      o       The object that the prepared object reflects
 *  @returns            A prepared object
 */
KVIN.prototype.prepare =  function prepare (seen, o, where) {
  let i, ret
  let po = {}

  if (typeof o === 'number') {
    return prepare$number(o)
  }
  if (typeof o === 'bigint') {
    return prepare$bigint(o)
  }
  if (typeof o === 'symbol')
    return prepare$symbol(o, seen);

  if (this.isPrimitiveLike(o, seen)) {
    if (!Array.isArray(o) || o.length < this.scanArrayThreshold)
      return prepare$primitive(o, where)
  }
  if (typeof o === 'undefined') {
    return prepare$undefined(o)
  }
  /* value types below here can be used as targets of cycles */
  if ((i = seen.indexOf(o)) === -1) {
    seen.push(o)
  } else {
    return { seen: i }
  }
  if (Array.isArray(o)) {
    return this.prepare$Array(seen, o, where)
  }
  if (ArrayBuffer.isView(o)) {
    return this.prepare$ArrayBuffer(o)
  }
  if (o.constructor === this.standardObjects.ArrayBuffer) {
    return this.prepare$ArrayBuffer(o)
  }
  if (o.constructor === Map) {
    return this.prepare$Map(seen, o, where)
  }
  if (o.constructor === WeakMap) {
    return this.prepare$WeakMap(o)
  }
  if (o.constructor === String || o.constructor === Number || o.constructor === Boolean) {
    return this.prepare$boxedPrimitive(o)
  }
  if (o.constructor === RegExp) {
    return this.prepare$RegExp(o)
  }
  if (o.constructor === Set)
    return this.prepare$Set(seen, o, where);

  if (o instanceof Promise || o instanceof this.standardObjects.Promise)
    return this.prepare$Promise(seen, o, where);

  if (o instanceof Error || o instanceof this.standardObjects.Error) {
    /* special-case Error to get non-enumerable properties */
    return this.prepare$Error(seen, o, where);
  }

  if (typeof o.constructor === 'undefined') {
    console && console.warn('KVIN Warning: ' + where + ' is missing .constructor -- skipping')
    return prepare$undefined(o)
  }

  ret = { ctr: this.ctors.indexOf(o.constructor), ps: po };
  if (ret.ctr === -1)
    ret.ctr = o.constructor.name || this.ctors.indexOf(this.standardObjects.Object);

  if (typeof o === 'function') {
    ret.fnName = o.name
  }

  if (typeof o.toKVIN === 'function')
    return Object.assign(ret, o.toKVIN(o, this));
  else if (typeof o.toJSON === 'function') {
    ret.arg = o.toJSON();
    /* toJSON() is null for an invalid date, and new Date(null) is the epoch */
    if (ret.arg === null && o.constructor === this.standardObjects.Date)
      ret.arg = 'Invalid Date';
  }
  else if (o.toString !== this.standardObjects.Object.prototype.toString)
    ret.arg = o.toString();

  if (typeof o.hasOwnProperty === 'undefined') {
    return ret;
  }

  /* Iterate over the properties and prepare each in turn, recursing
   * with a depth-first traversal of the object graph. Iteration order
   * must match unprepare()!
   */
  for (let prop in o) {
    if (!o.hasOwnProperty(prop)) {
      continue
    }

    switch (typeof o[prop]) {
      case 'number':
        po[prop] = prepare$number(o[prop]);
        break;
      case 'bigint':
        po[prop] = prepare$bigint(o[prop]);
        break;
      case 'function':
      case 'object':
        if (o[prop] !== null) {
          if (typeof o[prop].constructor !== 'undefined'
              && o[prop].constructor !== this.standardObjects.Object && o[prop].constructor.constructor !== this.standardObjects.Object
              && o[prop].constructor !== this.standardObjects.Function && o[prop].constructor.constructor !== this.standardObjects.Function
              && o[prop].constructor !== this.standardObjects.Function && o[prop].constructor.constructor.name !== "Function" /* vm context issue /wg aug 2020 */
            ) {
            throw new Error(`Cannot serialize property ${where}.${prop} - multiple inheritance is not supported.`);
          }
          if ((i = seen.indexOf(o[prop])) === -1) {
            po[prop] = this.prepare(seen, o[prop], where + '.' + prop)
          } else {
            po[prop] = { seen: i }
          }
          break
        } /* else fallthrough null -> primitive */
      case 'boolean':
      case 'string':
        po[prop] = prepare$primitive(o[prop], where + '.' + prop)
        break
      case 'symbol':
        po[prop] = prepare$symbol(o[prop], seen);
        break;
      case 'undefined':
        po[prop] = prepare$undefined(o[prop])
        break
      default:
        throw new TypeError('Cannot serialize property ' + prop + ' which is a ' + typeof o[prop])
    }
  }

  return ret
}

/** Prepare an Array.  Sparse arrays and arrays with properties
 *  are supported, and represented reasonably efficiently, as are
 *  arrays of repeated values.
 *
 *  @param   seen   The current seen list for this marshal - things pointers point to
 *  @param   o      The array we are preparing
 *  @param   where  Human description of where we are in the object, for debugging purposes
 */
 KVIN.prototype.prepare$Array = function prepare$Array (seen, o, where) {
  let pa = { arr: [] }
  let keys = Object.keys(o)
  let lastJson = NaN
  let json
  let lstTotal = 0

  for (let i = 0; i < o.length; i++) {
    if (!o.hasOwnProperty(i)) {
      break /* sparse array */
    }
    if (typeof o[i] !== 'object' && this.isPrimitiveLike(o[i], seen)) {
      pa.arr.push(o[i])
    } else {
      pa.arr.push(this.prepare(seen, o[i], where + '.' + i))
    }

    json = JSON.stringify(pa.arr[pa.arr.length - 1])
    if (json === lastJson && !promisePlaceholders.has(pa.arr[pa.arr.length - 1])) {
      if (pa.arr[pa.arr.length - 2].lst) {
        pa.arr[pa.arr.length - 2].lst++
        pa.arr.length--
        lstTotal++
      } else {
        pa.arr[pa.arr.length - 1] = {lst: 1}
      }
    } else {
      lastJson = json
    }
  }

  if (keys.length !== o.length) {
    /* sparse array or array with own properties - difference between sparse entry and value=undefined preserved */
    let psKeys = []
    for (let j = 0; j < keys.length; j++) {
      let key = keys[j]
      let idx = +key
      if (idx < j && pa.arr.hasOwnProperty(idx)) { /* test order for speed */
        continue
      }
      if (typeof idx === 'number' && o.hasOwnProperty(idx + 1)) {
        let island = { '@':idx, arr:[] }
        /* island of data inside sparse array */
        if (!pa.isl) {
          pa.isl = []
        }
        for (let k = idx; o.hasOwnProperty(k); k++) {
          island.arr.push(o[k])
        }
        j += island.arr.length - 1
        /* islands left as plain arrays are serialized by JSON.stringify alone */
        if (island.arr.length >= this.scanArrayThreshold || !island.arr.every(el => el === null || (typeof el !== 'object' && this.isPrimitiveLike(el)))) {
          island.arr = this.prepare(seen, island.arr, where + '.' + 'isl@' + idx)
        }
        pa.isl.push(island)
        continue
      }
      psKeys.push(key)
    }

    /* unprepare$Array reads every island before any property, so prepare them in that order */
    for (let key of psKeys) {
      if (!pa.hasOwnProperty('ps')) {
        pa.ps = {}
      }
      if (typeof o[key] !== 'object' && this.isPrimitiveLike(o[key], seen)) {
        pa.ps[key] = o[key]
      } else {
        pa.ps[key] = this.prepare(seen, o[key], where + '.' + key)
      }
    }
  }

  if (pa.arr.length + lstTotal !== o.length) {
    pa.len = o.length
  }
  return pa
}

/** Prepare a Map.  This can be robustly handled with the existing array preparation, as
 *  long as we differentiate it from normal arrays and treat keys and values separately.
 *
 *  @param   seen   The current seen list for this marshal - things pointers point to
 *  @param   o      The Map we are preparing
 *  @param   where  Human description of where we are in the object, for debugging purposes
 */
 KVIN.prototype.prepare$Map = function prepare$Map (seen, o, where) {

  let pm = { mapKeys: [], mapVals: [] }

  /* unprepare$Map rebuilds these arrays with unprepare$Array, which puts each on the seen list */
  let mapKeyArr = Array.from(o.keys());
  seen.push(mapKeyArr);
  pm.mapKeys = this.prepare$Array(seen, mapKeyArr, where);

  let mapValArr = Array.from(o.values());
  seen.push(mapValArr);
  pm.mapVals = this.prepare$Array(seen, mapValArr, where);

  let keys = Object.keys(o)
  if (keys.length !== o.length) {
    for (let j = 0; j < keys.length; j++) {
      let key = keys[j]
      if (!pm.hasOwnProperty('ps')) {
        pm.ps = {}
      }
      if (typeof o[key] !== 'object' && this.isPrimitiveLike(o[key])) {
        pm.ps[key] = o[key]
      } else {
        pm.ps[key] = this.prepare(seen, o[key], where + '.' + key)
      }
    }
  }

  return pm;
}

/** Prepare a WeakMap. The closest to correct behaviour for a WeakMap serialized over
 *  a network is for the resulting WeakMap to be empty, since the WeakMap keys are
 *  by design never directly referenced or retained, and cannot be iterated on.
 *  This is why we pass an empty array to the constructor.
 *
 *  @param   o      The WeakMap we are preparing
 */
 KVIN.prototype.prepare$WeakMap = function prepare$WeakMap (o) {
  return { ctr: this.ctors.indexOf(o.constructor), arg: [] }
}

/** Detect JavaScript strings which contain ill-formed UTF-16 sequences */
function notUnicode(s) {
  if (/[\ud800-\udbff][^\udc00-\udfff]/.test(s)) {
    return true /* high-surrogate without low-surrogate */
  }

  if (/[^\ud800-\udbff][\udc00-\udfff]/.test(s)) {
    return true /* low-surrogate without high-surrogate */
  }

  return false
}
/** Prepare an ArrayBuffer into UCS-2, returning null when we cannot guarantee
 *  that the UCS-2 is also composed of valid UTF-16 code points
 *
 *  @see unprepare$ArrayBuffer16
 */
KVIN.prototype.prepare$ArrayBuffer16 = function prepare$ArrayBuffer16 (o) {
  let ret = { ctr: this.ctors.indexOf(o.constructor) }
  let nWords = Math.floor(o.byteLength / 2)
  let s = ''

  if (ret.ctr === -1)
    ret.ctr = o.constructor.name

  if (littleEndian) {
    let ui16 = new Uint16Array(o.buffer, o.byteOffset, nWords)
    for (let i = 0; i < nWords; i++) {
      s += String.fromCharCode(ui16[i])
    }
  } else {
    let ui8 = new Uint8Array(o.buffer, o.byteOffset, o.byteLength)
    for (let i = 0; i < nWords; i++) {
      s += String.fromCharCode((ui8[0 + (2 * i)] << 8) + (ui8[1 + (2 * i)]))
    }
  }

  let manyZeroes = '\u0000\u0000\u0000\u0000'
  if (!this.islEncoding || s.indexOf(manyZeroes) === -1) {
    ret.ab16 = s
  } else {
    /* String looks zero-busy: represent via islands of mostly non-zero (sparse string). */
    // let re = /([^\u0000]+/g
    let re = /([^\u0000]+(.{0,3}([^\u0000]|$))*)+/g // eslint-disable-line no-control-regex
    let island

    ret.isl16 = []
    ret.len = o.byteLength
    while ((island = re.exec(s))) {
      ret.isl16.push({0: island[0].replace(/\u0000*$/, ''), '@': island.index}) // eslint-disable-line no-control-regex
    }
  }
  if ((2 * nWords) !== o.byteLength) {
    let ui8 = new Uint8Array(o.buffer, o.byteOffset + o.byteLength - 1, 1)
    ret.eb = ui8[0]
  }

  if (ret.ab16 && notUnicode(ret.ab16)) {
    return null
  } else  if (ret.isl16) {
    for (let i = 0; i < ret.isl16.length; i++) {
      if (notUnicode(ret.isl16[i][0])) {
        return null
      }
    }
  }
  return ret
}

/** Encode an ArrayBuffer (TypedArray) into a string composed solely of Latin-1 characters.
 *  Strings with many zeroes will be represented as sparse-string objects.
 */
KVIN.prototype.prepare$ArrayBuffer8 = function prepare$ArrayBuffer8 (o) {
  let ret = { ctr: this.ctors.indexOf(o.constructor) }

  if (ret.ctr === -1)
    ret.ctr = o.constructor.name

  const mss = this.stackLimit || this.maxFunArgs - 1;
  let ui8 = new Uint8Array(o.buffer, o.byteOffset, o.byteLength)
  let segments = []
  let s

  for (let i=0; i < ui8.length / mss; i++) {
    segments.push(String.fromCharCode.apply(null, ui8.slice(i * mss, (i + 1) * mss)))
  }
  s = segments.join('')

  let manyZeroes = '\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000'
  if (!this.islEncoding || s.indexOf(manyZeroes) === -1)
    ret.ab8 = s;
  else
  {
    try
    {
      /* String looks zero-busy: represent via islands of mostly non-zero (sparse string). */
      const re = new RegExp(`([^\u0000]+(.{0,3}([^\u0000]|$)){0,${this.maxReRepeat}})+`, 'g');
      const isl8 = [];
      let island;
      while ((island = re.exec(s)))
        isl8.push({0: island[0].replace(/\u0000*$/, ''), '@': island.index}); // eslint-disable-line no-control-regex

      ret.isl8 = isl8;
      ret.len = o.byteLength;
    }
    catch(error)
    {
      /* fallback to ab8 encoding if the RegExp exceeds the call stack size */
      if (error.name !== 'RangeError')
        throw error;
      ret.ab8 = s;
    }
  }

  return ret
}

/** Encode an ArrayBuffer, DataView or TypedArray, trying multiple methods to determine
 *  optimimum size/performance.  The this.tune variable affects the behaviour of this code this:
 *
 *  "speed" - only do naive encoding: floats get represented as byte-per-digit strings
 *  "size" - try the naive and b64 encodings (naive, ab8 and ab16 with abEncoding); pick the smallest
 *  neither - try the naive encoding if under typedArrayPackThreshold and use if smaller than
 *            b64 (ab8 with abEncoding); otherwise, use b64 (ab8)
 *
 *  Only TypedArrays have a naive encoding, and not BigInt64Array or BigUint64Array.
 */
KVIN.prototype.prepare$ArrayBuffer = function prepare$ArrayBuffer (o) {
  let naive, naiveJSONLen;
  let ab8, ab8JSONLen;
  let ab16, ab16JSONLen;
  let b64;
  let ctr = this.ctors.indexOf(o.constructor)
  const view = ArrayBuffer.isView(o) ? o : new Uint8Array(o)
  const hasNaive = o.BYTES_PER_ELEMENT && !/^Big/.test(o.constructor.name)

  if (ctr === -1)
    ctr = o.constructor.name

  if (hasNaive
      && (this.tune === "speed" || this.tune === "size" || (o.byteLength < this.typedArrayPackThreshold))) {
    naive = { ctr: this.ctors.indexOf(o.constructor), arg: Array.prototype.map.call(o, jsonSafeNumber) }
    if (this.tune === "speed") {
      return naive
    }
  }

  naiveJSONLen = (naive && naive.ctr !== -1) ? JSON.stringify(naive).length : Infinity

  if (!this.abEncoding) {
    b64 = { ctr, b64: this.encodeBase64(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)) }
    if (naive && naiveJSONLen < JSON.stringify(b64).length) {
      return naive
    }
    return b64
  }

  ab8 = this.prepare$ArrayBuffer8(view)
  ab8.ctr = ctr
  if (this.tune !== "size") {
    if (naive && naiveJSONLen < JSON.stringify(ab8).length) {
      return naive
    }
    return ab8
  }

  ab16 = this.prepare$ArrayBuffer16(view)
  if (ab16)
    ab16.ctr = ctr
  ab8JSONLen = JSON.stringify(ab8).length;
  ab16JSONLen = ab16 ? JSON.stringify(ab16).length : Infinity

  if (ab16JSONLen < ab8JSONLen && ab16JSONLen < naiveJSONLen) {
    return ab16
  }
  if (naiveJSONLen < ab8JSONLen) {
    return naive
  }

  return ab8;
}

const base64Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
let base64Codes  /* base64Codes[value] is the char code of a base64 digit; made on first use */
let base64Values /* base64Values[charCode] is the value of a base64 digit, or 255; made on first use */

/** Encode the bytes in a Uint8Array as base64, with the fastest method the platform has */
KVIN.prototype.encodeBase64 = function encodeBase64 (ui8) {
  const mss = this.stackLimit || this.maxFunArgs - 1;

  if (typeof ui8.toBase64 === 'function')
    return ui8.toBase64()

  if (typeof Buffer === 'function' && typeof Buffer.from === 'function')
    return Buffer.from(ui8.buffer, ui8.byteOffset, ui8.byteLength).toString('base64')

  if (typeof btoa === 'function')
    return btoa(stringFromCharCodes(ui8, mss))

  return encodeBase64$js(ui8, mss)
}

/** Decode a base64 string into a Uint8Array which owns its whole ArrayBuffer */
KVIN.prototype.decodeBase64 = function decodeBase64 (s) {
  if (typeof s !== 'string' || s.length % 4 !== 0)
    throw invalidBase64()

  /* fromBase64, Buffer and atob skip whitespace, which makes the output short */
  if (typeof Uint8Array.fromBase64 === 'function') {
    let ui8

    try {
      ui8 = Uint8Array.fromBase64(s)
    } catch(error) {
      throw invalidBase64()
    }
    if (ui8.byteLength !== decodedLength(s))
      throw invalidBase64()
    return ui8
  }

  if (typeof Buffer === 'function' && typeof Buffer.from === 'function') {
    /* Buffer also skips other characters which are not base64 digits */
    const buf = Buffer.from(s, 'base64')
    if (buf.byteLength !== decodedLength(s))
      throw invalidBase64()
    if (buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength)
      return new Uint8Array(buf.buffer)
    return new Uint8Array(buf) /* small Buffers share a pool; copy out of it */
  }

  if (typeof atob === 'function') {
    let bin

    try {
      bin = atob(s)
    } catch(error) {
      throw invalidBase64()
    }
    if (bin.length !== decodedLength(s))
      throw invalidBase64()

    const ui8 = new Uint8Array(bin.length)
    for (let i=0; i < bin.length; i++)
      ui8[i] = bin.charCodeAt(i)
    return ui8
  }

  return decodeBase64$js(s)
}

function invalidBase64() {
  return new Error('Invalid base64 encoding')
}

/** Number of bytes encoded by a base64 string whose length is a multiple of 4 */
function decodedLength(s) {
  const padding = s.endsWith('==') ? 2 : (s.endsWith('=') ? 1 : 0)
  return (s.length / 4) * 3 - padding
}

/** Make a string from an array of char codes, mss codes at a time */
function stringFromCharCodes(codes, mss) {
  let segments = []

  for (let i=0; i < codes.length; i += mss)
    segments.push(String.fromCharCode.apply(null, codes.subarray(i, i + mss)))

  return segments.join('')
}

/** Encode the bytes in a Uint8Array as base64, on platforms with no native base64 */
function encodeBase64$js(ui8, mss) {
  const out = new Uint8Array(Math.ceil(ui8.length / 3) * 4)
  const whole = ui8.length - (ui8.length % 3)
  let j = 0

  if (!base64Codes) {
    base64Codes = new Uint8Array(64)
    for (let i=0; i < 64; i++)
      base64Codes[i] = base64Chars.charCodeAt(i)
  }

  for (let i=0; i < whole; i += 3) {
    const n = (ui8[i] << 16) | (ui8[i + 1] << 8) | ui8[i + 2]

    out[j++] = base64Codes[(n >> 18) & 63]
    out[j++] = base64Codes[(n >> 12) & 63]
    out[j++] = base64Codes[(n >> 6) & 63]
    out[j++] = base64Codes[n & 63]
  }

  if (whole < ui8.length) {
    const n = (ui8[whole] << 16) | ((whole + 1 < ui8.length ? ui8[whole + 1] : 0) << 8)

    out[j++] = base64Codes[(n >> 18) & 63]
    out[j++] = base64Codes[(n >> 12) & 63]
    out[j++] = whole + 1 < ui8.length ? base64Codes[(n >> 6) & 63] : 61 /* = */
    out[j++] = 61 /* = */
  }

  return stringFromCharCodes(out, mss)
}

/** Decode a base64 string, on platforms with no native base64 */
function decodeBase64$js(s) {
  const ui8 = new Uint8Array(decodedLength(s))
  const padded = s.endsWith('=') ? s.length - 4 : s.length /* where the padded quad starts */
  let bad = 0

  if (!base64Values) {
    base64Values = new Uint8Array(128).fill(255)
    for (let i=0; i < base64Chars.length; i++)
      base64Values[base64Chars.charCodeAt(i)] = i
  }

  function value(i) {
    const c = s.charCodeAt(i)
    return c < 128 ? base64Values[c] : 255
  }

  let j = 0
  for (let i=0; i < padded; i += 4) {
    const a = value(i), b = value(i + 1), c = value(i + 2), d = value(i + 3)

    bad |= a | b | c | d
    ui8[j++] = (a << 2) | (b >> 4)
    ui8[j++] = ((b & 15) << 4) | (c >> 2)
    ui8[j++] = ((c & 3) << 6) | d
  }

  if (padded < s.length) {
    const a = value(padded), b = value(padded + 1)

    bad |= a | b
    ui8[j++] = (a << 2) | (b >> 4)
    if (j < ui8.length) {
      const c = value(padded + 2)

      bad |= c
      ui8[j++] = ((b & 15) << 4) | (c >> 2)
    }
  }

  if (bad & 0x80)
    throw invalidBase64()

  return ui8
}

/* JSON has no NaN, Infinity or -0; typed array constructors convert these strings back */
function jsonSafeNumber(n) {
  if (Object.is(n, -0))
    return '-0'
  return Number.isFinite(n) ? n : String(n)
}

KVIN.prototype.prepare$RegExp = function prepare$RegExp (o) {
  return {
    ctr: this.ctors.indexOf(o.constructor),
    args: [ o.source, o.flags ],
  };
}

/**
 * Prepare a Set. Effectively wraps prepare$Array .
 *  @param   seen   The current seen list for this marshal - things pointers point to
 *  @param   set    The set we are preparing
 *  @param   where  Human description of where we are in the object, for debugging purposes
 */
KVIN.prototype.prepare$Set = function prepare$Set (seen, set, where) {
  const elements = this.prepare$Array(seen, Array.from(set.values()), where);
  return {
    set: elements,
  };
}

KVIN.prototype.unprepare$Set = function unprepare$Set (seen, po, position) {
  const set = new Set();
  for (let element of this.unprepare$Array(seen, po.set, position, set))
    set.add(element);
  return set;
}

/* Prepared promises are empty until they settle, so they must not be run-length encoded as repeats */
const promisePlaceholders = new WeakSet();

KVIN.prototype.prepare$Promise = function prepare$Promise(seen, promise, where)
{
  if (!seen.promises)
    throw new Error(`synchronous invocation cannot marshal Promise ${where}`);
  const ret = { /* placeholder */ };
  promisePlaceholders.add(ret);

  /* Outcomes settle after the synchronous part of marshal has finished, so seen holds the whole
   * graph by then. Each outcome is prepared against its own copy, so its back-references to the
   * graph are valid no matter in which order promises settle. */
  const prepareOutcome = (how, value) => {
    const scope = seen.slice();
    scope.promises = seen.promises;
    ret[how] = this.prepare(scope, value, where + '$' + how);
  };
  seen.promises.push(promise.then(value => prepareOutcome('resolve', value),
                                  error => prepareOutcome('reject',  error)));
  return ret;
}

KVIN.prototype.prepare$boxedPrimitive = function prepare$boxedPrimitive (o) {
  /* new Boolean('false') is true; Numbers stay strings so that NaN and Infinity survive JSON */
  const arg = o.constructor === this.standardObjects.Boolean ? o.valueOf() : o.toString();
  return { ctr: this.ctors.indexOf(o.constructor), arg }
}

function prepare$bigint (n) {
  return { bigint: n.toString() }
}

function prepare$number (n) {
  if (!Number.isFinite(n))
    return { number: n + '' };

  if (1/n === -Infinity)
    return { json: "-0" };

  return n;
}

/* Store primitives and sort-of-primitives (like object literals) directly */
function prepare$primitive (primitive, _where) {
  switch (typeof primitive) {
    case 'boolean':
    case 'number': /* not all cases, see prepare$number */
    case 'string':
      return primitive;
  }
  return { raw: primitive };
}

function prepare$undefined (_o) {
  return { undefined: true }
}

/* A symbol without a description is written with null, since JSON.stringify drops undefined properties */
function prepare$symbol(o, seen)
{
  var i;
  if ((i = seen.indexOf(o)) !== -1)
    return { seen: i };
  else
  {
    seen.push(o);
    return { symbol: o.description === undefined ? null : o.description };
  }
}

/** Prepare a value for serialization
 *  @param      what any (supported) js value
 *  @param {Array}    __seen     list of objects and functions that were seen during traversal.
 *  @returns    an object which can be serialized with json
 */
KVIN.prototype.marshal = function serialize$$marshal (what, __seen = []) {
  return {_serializeVerId: this.serializeVerId, what: this.prepare(__seen, what, 'top')}
}

/**
 * Prepare a value that is a Promise or contains a Promise for serialization.
 *
 * Removes cycles in objects to enable stringification using `JSON.stringify`.
 *
 * @param   {*} value A supported js value that can be marshalled
 * @returns {Promise<object>} An object which can be serialized with
 * `JSON.stringify`
 */
KVIN.prototype.marshalAsync = async function serialize$$marshalAsync(value)
{
  const seen = [];
  seen.promises = [];

  const marshalledObject = this.marshal(value, seen);

  /* preparing an outcome can find more promises */
  for (let settled = 0; settled < seen.promises.length;)
  {
    const batch = seen.promises.slice(settled);
    settled = seen.promises.length;
    await Promise.allSettled(batch);
  }
  return marshalledObject;
}

/** Turn a marshaled (prepared) value back into its original form
 *  @param      obj     a prepared object - the output of this.marshal()
 *  @returns    object  an object resembling the object originally passed to this.marshal()
 */
KVIN.prototype.unmarshal = function serialize$$unmarshal (obj) {
  if (typeof obj !== 'object' || obj === null) {
    throw new Error(`Cannot unmarshal type ${typeof obj} or null.`)
  }
  if (!obj.hasOwnProperty('_serializeVerId')) {
    throw new Error('Invalid serialization format (not KVIN)');
  }
  switch (obj._serializeVerId) {
    case 'v4':
    case 'v5':
    case 'v6':
    case 'v7':
    case 'v8':
    case 'v9':
    case 'v10':
      break
    default:
      throw new Error(`Cannot unmarshal ${obj._serializeVerId} objects - please update Kvin`)
  }
  const seen = [];
  seen.pending = [];
  const value = this.unprepare(seen, obj.what, 'top');
  settlePending(seen);
  return value;
}

/** Serialize a value.
 *  @param      what    The value to serialize
 *  @returns    The JSON serialization of the prepared object representing what.
 */
KVIN.prototype.serialize = function serialize (what) {
  return JSON.stringify(this.marshal(what))
}

/**
 * Serialize a value that is a Promise or contains Promises.
 *
 * @param   {*} value The value to serialize
 * @returns {Promise<string>} A JSON serialization representing the value
 */
KVIN.prototype.serializeAsync = async function serializeAsync(value) {
  return JSON.stringify(await this.marshalAsync(value))
}

/** Deserialize a value.
 *  @param      str     The JSON serialization of the prepared object representing the value.
 *  @returns    The deserialized value
 */
KVIN.prototype.deserialize = function deserialize (str) {
  if (typeof str !== 'string') {
    throw new Error(`Cannot deserialize type ${typeof str}`)
  }
  return this.unmarshal(JSON.parse(str))
}

KVIN.prototype.serializeVerId = 'v10';

/* JSON-like interface */
KVIN.prototype.parse = KVIN.prototype.deserialize;
KVIN.prototype.stringify = KVIN.prototype.serialize;
KVIN.prototype.stringifyAsync = KVIN.prototype.serializeAsync;

exports.base_kvin = new KVIN();

for (let prop in exports.base_kvin)
{
  if (typeof exports.base_kvin[prop] === 'function')
    exports[prop] = exports.base_kvin[prop].bind(exports);
  else {
    exports[prop] = exports.base_kvin[prop]
  }
}

exports.KVIN = KVIN;
/* end of module */ })}
