import { describe, expect, it } from 'vitest';
import {
  compactJsonRaw,
  escapeJsonStringContent,
  looksLikeJson,
  parseJsonCst,
} from '../../src/core/json-cst.ts';

describe('json-cst: parseJsonCst', () => {
  it('parses valid RFC 8259 primitives and records exact UTF-16 source spans', () => {
    const input = '{\n  "str": "hello",\n  "num": -42.50e+2,\n  "flag": true,\n  "empty": null\n}';
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves).toHaveLength(4);

    for (const leaf of result.leaves) {
      expect(input.slice(leaf.rawStart, leaf.rawEnd)).toBe(leaf.raw);
    }

    expect(result.leaves[0]).toMatchObject({
      type: 'string',
      raw: '"hello"',
      decodedValue: 'hello',
      keyName: 'str',
    });
    expect(result.leaves[1]).toMatchObject({
      type: 'number',
      raw: '-42.50e+2',
      decodedValue: '-42.50e+2',
      keyName: 'num',
    });
    expect(result.leaves[2]).toMatchObject({
      type: 'boolean',
      raw: 'true',
      decodedValue: 'true',
      keyName: 'flag',
    });
    expect(result.leaves[3]).toMatchObject({
      type: 'null',
      raw: 'null',
      decodedValue: 'null',
      keyName: 'empty',
    });
  });

  it('preserves duplicate object keys in source order', () => {
    const input = '{"token":"first","token":"second","count":1,"count":2}';
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves).toHaveLength(4);
    expect(result.leaves.map((l) => [l.keyName, l.decodedValue])).toEqual([
      ['token', 'first'],
      ['token', 'second'],
      ['count', '1'],
      ['count', '2'],
    ]);
  });

  it('retains the parent key for nested strings without changing the immediate key', () => {
    const input = '{"name":"a","users":[[{"name":["b"],"contact":{"name":"c"}}]],"product":{"name":"d"}}';
    const { leaves } = parseJsonCst(input);
    expect(leaves.map((l) => [l.parentKey, l.keyName, l.decodedValue])).toEqual([
      [undefined, 'name', 'a'], ['users', 'name', 'b'], ['contact', 'name', 'c'], ['product', 'name', 'd'],
    ]);
  });

  it('preserves large integers and decimal/exponent notation verbatim', () => {
    const input = '{"big":9007199254740993123456,"neg":-9007199254740993999999,"price":1.00,"sci":1e+5,"frac":0.00010}';
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves.map((l) => l.raw)).toEqual([
      '9007199254740993123456',
      '-9007199254740993999999',
      '1.00',
      '1e+5',
      '0.00010',
    ]);
    expect(result.leaves.map((l) => l.decodedValue)).toEqual([
      '9007199254740993123456',
      '-9007199254740993999999',
      '1.00',
      '1e+5',
      '0.00010',
    ]);
  });

  it('decodes escape sequences including \\u0040 and UTF-16 surrogate pairs', () => {
    const input = '{"email":"maya\\u0040example.com","emoji":"\\uD83D\\uDE00","ctrl":"line1\\nline2\\t\\\\\\"end"}';
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves[0]?.decodedValue).toBe('maya@example.com');
    expect(result.leaves[0]?.raw).toBe('"maya\\u0040example.com"');
    expect(result.leaves[1]?.decodedValue).toBe('😀');
    expect(result.leaves[2]?.decodedValue).toBe('line1\nline2\t\\"end');

    // Exact source spans still line up with raw text
    for (const leaf of result.leaves) {
      expect(input.slice(leaf.rawStart, leaf.rawEnd)).toBe(leaf.raw);
    }
  });

  it('propagates key names into nested arrays', () => {
    const input = '{"api_keys":["k1",["k2","k3"]],"matrix":[[1,2],[3,4]],"users":[{"password":"p1"}]}';
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves.map((l) => [l.keyName, l.decodedValue])).toEqual([
      ['api_keys', 'k1'],
      ['api_keys', 'k2'],
      ['api_keys', 'k3'],
      ['matrix', '1'],
      ['matrix', '2'],
      ['matrix', '3'],
      ['matrix', '4'],
      ['password', 'p1'],
    ]);
  });

  it('handles deep nesting (500+ levels) iteratively without stack overflow', () => {
    const depth = 600;
    const input = '['.repeat(depth) + '"deep"' + ']'.repeat(depth);
    const result = parseJsonCst(input);

    expect(result.valid).toBe(true);
    expect(result.leaves).toHaveLength(1);
    expect(result.leaves[0]?.decodedValue).toBe('deep');
    expect(input.slice(result.leaves[0]!.rawStart, result.leaves[0]!.rawEnd)).toBe('"deep"');

    const objInput = '{"a":'.repeat(550) + '1' + '}'.repeat(550);
    const objResult = parseJsonCst(objInput);
    expect(objResult.valid).toBe(true);
    expect(objResult.leaves).toHaveLength(1);
    expect(objResult.leaves[0]).toMatchObject({ type: 'number', decodedValue: '1', keyName: 'a' });
  });

  it('rejects invalid RFC 8259 JSON with error metadata', () => {
    const invalids = [
      '',
      '   ',
      '{"a":1,}', // trailing comma
      '[1,2,]', // trailing comma in array
      "{'a':1}", // single quotes
      '{a:1}', // unquoted key
      '{"num":01}', // leading zero
      '{"num":1.}', // trailing decimal point
      '{"num":.5}', // leading decimal point
      '{"str":"line\nbreak"}', // unescaped newline
      '{"str":"\\u123"}', // truncated unicode escape
      '{"a":1} trailing', // trailing garbage
      '{"a":', // truncated
      'undefined',
    ];

    for (const input of invalids) {
      const result = parseJsonCst(input);
      expect(result.valid, `expected invalid for: ${JSON.stringify(input)}`).toBe(false);
      expect(result.errorMessage).toBeTruthy();
      expect(typeof result.errorOffset).toBe('number');
    }
  });
});

describe('json-cst: compactJsonRaw', () => {
  it('removes whitespace outside strings while preserving big ints, duplicate keys, escapes, and decimals', () => {
    const input = `{
      "big" : 9007199254740993123456 ,
      "price" : 1.00 ,
      "sci" : 1e+5 ,
      "escaped" : "maya\\u0040example.com" ,
      "spaced" : "keep   spaces  inside" ,
      "dup" : 1 ,
      "dup" : 2 ,
      "arr" : [ true , false , null ]
    }`;

    const compacted = compactJsonRaw(input);
    expect(compacted).toBe(
      '{"big":9007199254740993123456,"price":1.00,"sci":1e+5,"escaped":"maya\\u0040example.com","spaced":"keep   spaces  inside","dup":1,"dup":2,"arr":[true,false,null]}',
    );
  });

  it('escapes JSON string content accurately', () => {
    expect(escapeJsonStringContent('a"b\\c\nd\re\tf\b\f')).toBe('a\\"b\\\\c\\nd\\re\\tf\\b\\f');
    expect(escapeJsonStringContent('\u0000\u001f')).toBe('\\u0000\\u001f');
  });

  it('distinguishes JSON-like inputs from bracketed log lines in looksLikeJson', () => {
    expect(looksLikeJson('{"a":1}')).toBe(true);
    expect(looksLikeJson('  [1, 2, 3]')).toBe(true);
    expect(looksLikeJson('not json', 'payload.json')).toBe(true);
    expect(looksLikeJson('[INFO] starting server')).toBe(false);
    expect(looksLikeJson('[2026-12-19] request ok')).toBe(false);
    expect(looksLikeJson('INFO retry order=ORD-8841')).toBe(false);
  });
});
