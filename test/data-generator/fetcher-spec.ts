import 'jest-extended';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DataEntity } from '@terascope/core-utils';
import { JobConfigParams, OpConfig } from '@terascope/job-components';
import { FieldType } from '@terascope/types';
import { WorkerTestHarness } from 'teraslice-test-harness';
import { IDType, DateOptions } from '../../asset/src/data_generator/interfaces.js';

describe('data_generator fetcher', () => {
    let harness: WorkerTestHarness;

    afterEach(async () => {
        if (harness) {
            await harness.shutdown();
        }
    });

    async function makeFetcherTest(config: Partial<OpConfig> = {}) {
        const opConfig: OpConfig = Object.assign({}, { _op: 'data_generator' }, config);
        const job: JobConfigParams = {
            name: 'test-job',
            active: true,
            analytics: false,
            autorecover: false,
            assets: [],
            lifecycle: 'once',
            max_retries: 0,
            probation_window: 30000,
            slicers: 1,
            workers: 1,
            env_vars: {},
            apis: [],
            operations: [
                opConfig,
                {
                    _op: 'noop',
                },
            ],
        };
        harness = new WorkerTestHarness(job);

        await harness.initialize();
        return harness;
    }

    describe('when using a schema', () => {
        const schemaPath = fileURLToPath(new URL('./custom-schema.ts', import.meta.url));

        it.each([
            schemaPath,
            path.relative(process.cwd(), schemaPath),
            fileURLToPath(new URL('./custom-schema.json', import.meta.url))
        ])('should generate records from %s', async (filename) => {
            const test = await makeFetcherTest({ json_schema: filename });
            const records = await test.runSlice({ count: 2 });

            expect(records).toEqual([{ greeting: 'hello' }, { greeting: 'hello' }]);
        });

        it.each([
            'missing-schema.cjs',
            'invalid-schema.json'
        ])('should reject %s during initialization', async (name) => {
            const filename = fileURLToPath(new URL(name, import.meta.url));
            await expect(makeFetcherTest({ json_schema: filename })).rejects.toThrow(name);
        });

        it('should produces generated data', async () => {
            const test = await makeFetcherTest();
            const results = await test.runSlice({ count: 1 });

            expect(results.length).toEqual(1);
            expect(Object.keys(results[0]).length).toBeGreaterThan(1);
        });

        it('should return data from default schema', async () => {
            const test = await makeFetcherTest();
            const [data] = await test.runSlice({ count: 1 });

            expect(DataEntity.isDataEntity(data)).toBeTrue();
            expect(data.ip).toBeString();
            expect(data.userAgent).toBeString();
            expect(data.uuid).toBeString();
            expect(data.created).toBeString();
            expect(data.ipv6).toBeString();
            expect(data.location).toBeString();
            expect(data.bytes).toBeNumber();
        });

        it('should build an id if config is set', async () => {
            const test = await makeFetcherTest({ set_id: IDType.base64url });
            const [data] = await test.runSlice({ count: 1 });

            expect(data.id).toBeString();
        });

        it('should build an id and set starting key', async () => {
            const key = 'a';
            const test = await makeFetcherTest({ set_id: IDType.base64url, id_start_key: key });
            const [data] = await test.runSlice({ count: 1 });

            expect(data.id).toBeString();
            expect(data.id.charAt(0)).toEqual(key);
        });

        it('should produce dates of now', async () => {
            const field = 'test';
            const timeStart = new Date().getTime();

            const test = await makeFetcherTest({ format: DateOptions.dateNow, date_key: field });
            const [data] = await test.runSlice({ count: 1 });

            const generatedTime = new Date(data[field]).getTime();
            const timeEnd = new Date().getTime();

            expect(data).not.toHaveProperty('created');
            expect(data[field]).toBeString();

            const expression = timeStart <= generatedTime && generatedTime <= timeEnd;
            expect(expression).toBeTrue();
        });

        it('should produce dates of between', async () => {
            const field = 'test';
            const timeStart = new Date().getTime() + 100000;
            const timeEnd = new Date(timeStart).getTime() + 200000;

            const test = await makeFetcherTest({
                format: DateOptions.isoBetween,
                date_key: field,
                start: timeStart,
                end: timeEnd
            });

            const [data] = await test.runSlice({ count: 1 });

            const generatedTime = new Date(data[field]).getTime();

            expect(data).not.toHaveProperty('created');
            expect(data[field]).toBeString();

            const expression = timeStart <= generatedTime && generatedTime <= timeEnd;
            expect(expression).toBeTrue();
        });
    });

    describe('when using data type fields config', () => {
        it('should throw if invalid field config', async () => {
            expect.hasAssertions();
            try {
                await makeFetcherTest({
                    data_type_fields: { foo: 'foo' }
                });
            } catch (error: any) {
                expect(error?.message).toInclude('Field \\"foo\\" must have a valid field type');
            }
        });

        it('should be work when passed a data type config', async () => {
            const test = await makeFetcherTest({
                mode: 'data_type',
                data_type_config: {
                    fields: {
                        foo: { type: FieldType.String },
                        bar: { type: FieldType.Boolean },
                        obj: { type: FieldType.Object },
                        'obj.a': { type: FieldType.String },
                        'obj.b': { type: FieldType.Object },
                        'obj.b.nested': { type: FieldType.Object },
                        tup: { type: FieldType.Tuple },
                        'tup.0': { type: FieldType.String },
                        'tup.1': { type: FieldType.Number },
                    }
                }
            });

            const [data] = await test.runSlice({ count: 1 });

            expect(data).toMatchObject({
                foo: expect.any(String),
                bar: expect.any(Boolean),
                obj: {
                    a: expect.any(String),
                    b: { nested: expect.any(Object) }
                },
                'obj.a': expect.any(String),
                'obj.b': expect.any(Object),
                'obj.b.nested': expect.any(Object),
                tup: [expect.any(String), expect.any(Number)],
                'tup.0': expect.any(String),
                'tup.1': expect.any(Number),
            });
        });

        it('should be work when using the default data type config', async () => {
            const test = await makeFetcherTest({ mode: 'data_type' });

            const [data] = await test.runSlice({ count: 1 });

            expect(data).toMatchObject({
                ip: expect.any(String),
                userAgent: expect.any(String),
                uuid: expect.any(String),
                created: expect.any(String),
                ipv6: expect.any(String),
                location: {
                    latitude: expect.any(Number),
                    longitude: expect.any(Number),
                },
                bytes: expect.any(Number),
            });
        });
    });
});
