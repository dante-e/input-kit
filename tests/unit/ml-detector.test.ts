import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSource } from '../../src/core/input.ts';
import { predictContextNet } from '../../src/core/detection/ml/context-net.ts';
import { ML_REASON, predictHybridProb } from '../../src/core/detection/ml/index.ts';
import { predict } from '../../src/core/detection/ml/infer.ts';
import { CONTEXT_NET } from '../../src/core/detection/ml/nn-weights.ts';
import { MODEL } from '../../src/core/detection/ml/weights.ts';
import { detectAllFindings } from '../../src/core/detection/orchestration.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import {
  createEmptyReplacementMap,
  createEmptyReviewRules,
  makeDecisionKey,
} from '../../src/core/review.ts';

const rules = createEmptyReviewRules;
const source = (name: string, content: string) =>
  createSource({ id: name, name, content, origin: 'paste' });
const mlHits = (name: string, content: string) =>
  detectAllFindings([source(name, content)], rules(), { experimentalMl: true })
    .filter((f) => f.target === 'content' && f.reason === ML_REASON)
    .map((f) => f.matchValue);

describe('experimental ML detector (ContextNet + GBDT hybrid)', () => {
  it('gives the same GBDT, ContextNet, and hybrid probabilities as quantized Python', () => {
    const cases = JSON.parse(
      readFileSync(new URL('../fixtures/ml-parity.json', import.meta.url), 'utf8'),
    ) as Array<{
      features: number[];
      leftCtx: string;
      value: string;
      rightCtx: string;
      probability: number;
      nnProbability: number;
      hybridProbability: number;
    }>;
    expect(cases.length).toBeGreaterThan(100);
    for (const c of cases) {
      expect(predict(MODEL, c.features)).toBeCloseTo(c.probability, 8);
      expect(predictContextNet(CONTEXT_NET, c.leftCtx, c.value, c.rightCtx, c.features)).toBeCloseTo(
        c.nnProbability,
        5,
      );
      const hybProb = predictHybridProb(c.leftCtx, c.value, c.rightCtx, Float32Array.from(c.features));
      expect(hybProb).toBeCloseTo(c.hybridProbability, 5);
    }
  });

  it('catches unfamiliar IDs and tokens in logs and JSON while skipping timestamps', () => {
    expect(mlHits('a.log', 'INFO acctRef=92a8f1b77 policy: 88410023 at 11:49:03 done')).toEqual([
      '92a8f1b77',
      '88410023',
    ]);
    expect(mlHits('a.json', '{"acctRef":"92a8f1b77","n":88410023,"ok":true}')).toContain('92a8f1b77');
  });

  it('reads surrounding prose words when there is no explicit key', () => {
    expect(mlHits('a.log', 'bad token Zx81mQ4c from client, took 912 for member 4410')).toEqual([
      'Zx81mQ4c',
      '4410',
    ]);
  });

  it('catches path IDs while ignoring browser versions', () => {
    expect(mlHits('a.log', 'GET http://shop/customers/5d20e7b1c6f4/items agent=Firefox/34.0')).toEqual([
      '5d20e7b1c6f4',
    ]);
  });

  it('leaves order and cart IDs readable in every format', () => {
    const found = (name: string, text: string) =>
      detectAllFindings([source(name, text)], rules()).filter((f) => f.target === 'content').map((f) => f.matchValue);
    const uuid = '7c1e2d3a-1234-4bcd-9abc-1234567890ab';
    for (const [name, text] of [
      ['a.log', `Merged cart 00417032 into cart code #00417033, cartId=918273 quote_id=88213 cartGuid=${uuid}`],
      ['a.log', `order 00881234 shipped, Order [A-10293] failed, order_id=ord_9fKx27LmQ purchaseOrder=PO-77120, order ${uuid}`],
      ['a.log', `GET /users/current/carts/${uuid}/entries 200\nGET /orders/65f1a2b3c4d5e6f7a8b9c0d1 200`],
      ['a.log', `placed order ${uuid}\npublished ${uuid} to queue`],
      ['a.log', 'retry ref=ORD-8841'],
      ['a.jsonl', '{"cart":{"code":"00418340"}}\n{"orderNumber":100045}'],
      ['a.log', String.raw`body="{\"orderId\":\"00419205\"}"`],
      ['a.json', `{"order":{"id":"${uuid}","total":12},"cartId":"kLm9PXbcqRt9Wjnp42QvD6"}`],
    ] as const) {
      expect(found(name, text), text).toEqual([]);
    }
    // The words `order` and `cart` do not make other values safe.
    expect(found('a.log', 'cart_token=kLm9PXbcqRt9Wjnp42QvD6')).toEqual(['kLm9PXbcqRt9Wjnp42QvD6']);
    expect(found('a.log', 'cartOwner=leila.haddad')).toEqual(['leila.haddad']);
    expect(found('a.log', 'order 00881234 for customer 00991234')).toEqual(['00991234']);
    expect(found('a.log', 'orderId=4111111111111111')).toEqual(['4111111111111111']);
    expect(found('a.json', '{"order":{"id":"A-1","customerId":"C-88123"}}')).toEqual(['C-88123']);
  });

  it('reads keys inside escaped JSON', () => {
    expect(mlHits('a.log', String.raw`got "{\"userRef\":\"5d20e7b1c6f4\"}"`)).toEqual([
      '5d20e7b1c6f4',
    ]);
  });

  it('catches short sensitive codes while ignoring HTTP statuses and durations', () => {
    expect(mlHits('a.log', 'ccv=384 postal_code=94063 status=504 took 384 order_status=200')).toEqual([
      '384',
      '94063',
    ]);
  });

  it('reads keys from PHP, Ruby and quoted text', () => {
    expect(mlHits('a.log', `[ref_id] => 4K7Q2X91 "acctRef"=>"92a8f1b77" from "hbrandt7" failed`)).toEqual([
      '4K7Q2X91',
      '92a8f1b77',
      'hbrandt7',
    ]);
  });

  it('catches names, logins, and random strings without digits while ignoring code and prose', () => {
    expect(mlHits('a.log', 'user hbrandt signed in, user not found, loading report for user_agent=Firefox')).toEqual([
      'hbrandt',
    ]);
    expect(mlHits('a.log', 'UserService : Starting http://user/settings got qzxwvkjtrgbnmp')).toEqual([
      'qzxwvkjtrgbnmp',
    ]);
    expect(mlHits('a.json', '{"customerName":"Ada Brandt","title":"Blue Shirt"}')).toEqual([
      'Ada Brandt',
    ]);
  });

  it('skips values a rule already caught', () => {
    expect(mlHits('a.log', 'password=hunter2222 customer=CUST-8841')).toEqual([]);
    expect(mlHits('a.json', '{"password":"hunter2222","customerId":"cust_8841"}')).toEqual([]);
  });

  it('keeps Unicode names whole, including combining marks and supplementary characters', () => {
    // A rule finds the first two by their field
    expect(detectAllFindings([source('a.json', '{"customerName":"𠮷田","familyName":"張","displayName":"山田・太郎"}')], rules(), { experimentalMl: true }).map((f) => f.matchValue))
      .toEqual(['𠮷田', '張', '山田・太郎']);
    expect(mlHits('a.log', 'INFO user_name=Noe\u0308l locale=fr-CA\nINFO customer="Анна Смирнова" status=200'))
      .toEqual(['Noe\u0308l', 'Анна Смирнова']);
    expect(mlHits('a.log', 'INFO 请求成功，耗时 45ms\nWARN Ошибка подключения к серверу')).toEqual([]);
    expect(mlHits('a.json', '{"message":"تم الحفظ","user_status":"離線","productName":"青い帽子"}')).toEqual([]);
  });

  it('distinguishes a nested personal name from a product title using the same word', () => {
    expect(mlHits('a.json', '{"customer":{"name":"Rose"}}')).toEqual(['Rose']);
    expect(mlHits('a.json', '{"products":[{"name":"Rose"}]}')).toEqual([]);
    expect(mlHits('a.json', '{"theme":{"name":"Rose"},"brand":{"name":"Linen Studio"}}')).toEqual([]);
    // Unknown parent of `name` is genuinely ambiguous -> flagged as needsReview instead of auto-masked
    const unknown = detectAllFindings(
      [source('a.json', '{"acmeThing":{"name":"Rose"}}')],
      rules(),
      { experimentalMl: true },
    ).filter((f) => f.target === 'content' && f.reason === ML_REASON);
    expect(unknown).toMatchObject([{ matchValue: 'Rose', needsReview: true }]);
  });

  it('stops unquoted names and addresses at field boundaries and ordinary log words', () => {
    expect(mlHits('a.log', 'INFO user=Иван Петров status=200\nINFO street=45 Walnut Rd confirmed=true'))
      .toEqual(['Иван Петров', '45 Walnut Rd']);
    expect(mlHits('a.log', 'INFO user=Alice Login Failed status=500')).toEqual(['Alice']);
    expect(mlHits('a.log', 'INFO user=Zoë signed in')).toEqual(['Zoë']);
  });

  it('runs by default and can be switched off with experimentalMl: false', () => {
    const sources = [source('a.log', 'customer=cust_92a8f1b')];
    expect(detectAllFindings(sources, rules(), { experimentalMl: false })).toEqual([]);
    const found = detectAllFindings(sources, rules());
    expect(found).toMatchObject([
      { matchValue: 'cust_92a8f1b', severity: 'suggest', reason: ML_REASON },
    ]);
  });

  it('gives a value one placeholder across JSON and logs, and rechecks it', () => {
    const request = {
      revision: 1,
      sources: [
        source('a.json', '{"customerId":"cust_8841x"}'),
        source('a.log', 'INFO customer=cust_8841x done'),
      ],
      rules: rules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'plain' as const,
      replacementMap: createEmptyReplacementMap(),
      experimentalMl: true,
    };
    const masked = runPipeline(request);
    expect(masked.outputText).not.toContain('cust_8841x');
    expect(masked.outputText.match(/CUSTOMER_1/g)).toHaveLength(2);
    expect(masked.outputText).not.toContain('VALUE_');
    expect(masked.recheckFindings).toEqual([]);

    request.rules.valueDecisions[makeDecisionKey('identifier', 'cust_8841x')] = 'keep';
    const kept = runPipeline(request);
    expect(kept.outputText.match(/cust_8841x/g)).toHaveLength(2);
    expect(kept.recheckFindings.map((f) => [f.snippet, f.reason, f.keptByUser])).toEqual([
      ['cust_8841x', ML_REASON, true],
    ]);
  });

  it('assigns smart semantic labels and catches raw-context patterns (URL hosts, syslog, auth actors, JSON)', () => {
    const log = [
      'acctRef=92a8f1b77 parent=00f067aa0ba902b7 GET /v2/charges/ch_3Qk2LmZ81x',
      'Default file system [hdfs://node-ab-12:9000]',
      'Dec 10 06:55:46 ridgeway sshd[24200]: Failed authentication attempt for amara from 127.0.0.1',
    ].join('\n');
    const json = '{"mrn":"004518823","login_id":"hbrandt","name":"Maria Lopez","sortCode":"20-45-53"}';
    const found = detectAllFindings(
      [source('a.log', log), source('a.json', json)],
      rules(),
      { experimentalMl: true },
    );
    const byValue = new Map(found.map((f) => [f.matchValue, f.labelPrefix]));
    expect(byValue.get('92a8f1b77')).toBe('ACCOUNT');
    expect(byValue.get('00f067aa0ba902b7')).toBe('TRACE');
    expect(byValue.get('ch_3Qk2LmZ81x')).toBe('CHARGE');
    expect(byValue.get('amara')).toBe('USER');
    expect(byValue.get('004518823')).toBe('MRN');
    expect(byValue.get('hbrandt')).toBe('USER');
    expect(byValue.get('Maria Lopez')).toBe('NAME');
    expect(byValue.get('20-45-53')).toBe('BANK_CODE');
  });
});
