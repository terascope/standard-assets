import { Fetcher } from '@terascope/job-components';
import { DTConfigWithDataGenOpts } from '@terascope/types';
import { makeRandomDataSet } from '@terascope/data-mate';
import { Mocker } from 'mocker-data-generator';
import { faker } from '@faker-js/faker';
import Randexp from 'randexp';
import Chance from 'chance';
import { pathToFileURL } from 'node:url';
import { isSimpleObject, pDelay, TSError } from '@terascope/core-utils';
import { DataGenerator, CounterResults } from './interfaces.js';
import defaultSchema from './modes/data-schema.js';
import defaultDataType from './modes/data-type.js';

const chance = new Chance();

export default class DataGeneratorFetcher extends Fetcher<DataGenerator> {
    dataSchema: Record<string, any> | undefined;
    dataTypeConfig: DTConfigWithDataGenOpts | undefined;
    private fetchFn!: (count: number) => Promise<Record<string, any>[]>;

    async initialize(): Promise<void> {
        await super.initialize();
        const { opConfig } = this;
        const mode = opConfig.mode || 'json_schema';

        if (mode === 'json_schema') {
            this.dataSchema = await parsedSchema(opConfig);
            this.fetchFn = this.bySchema;
        } else {
            this.dataTypeConfig = parsedDataTypeConfig(opConfig);
            this.fetchFn = this.byDataType;
        }
    }

    async fetch(slice?: CounterResults): Promise<Record<string, any>[]> {
        if (slice == null) return [];

        if (this.opConfig.stress_test) {
            return this.fetchFn(slice.count);
        }

        // default is zero
        if (this.opConfig.delay > 0) {
            const secondsToMilliseconds = this.opConfig.delay * 1000;
            await pDelay(secondsToMilliseconds);
        }

        return this.fetchFn(slice.count);
    }

    private async byDataType(count: number) {
        if (!this.dataTypeConfig?.fields) throw new Error('Invalid Data Generator config - missing data type config');

        return makeRandomDataSet(
            this.dataTypeConfig.fields,
            count,
            this.opConfig.stress_test
        ) || [];
    }

    private async bySchema(count: number) {
        if (!this.dataSchema) throw new Error('Invalid Data Generator config - missing schema');

        const mocker = new Mocker();
        return mocker
            .addGenerator('faker', faker)
            .addGenerator('chance', chance)
            .addGenerator('randexp', Randexp, (Generator, input) => new Generator(input).gen())
            .schema('schema', this.dataSchema, this.opConfig.stress_test ? 1 : count)
            .build()
            .then((dataObj) => {
                if (this.opConfig.stress_test) {
                    const results = [];
                    const data = dataObj.schema[0];
                    for (let i = 0; i < count; i += 1) {
                        results.push(data);
                    }
                    return results;
                }
                return dataObj.schema;
            })
            .catch((err) => Promise.reject(new TSError(err, { reason: 'could not generate mocked data' })));
    }
}

async function parsedSchema(opConfig: DataGenerator) {
    if (!opConfig.json_schema) return defaultSchema(opConfig, {});

    const url = pathToFileURL(opConfig.json_schema);
    try {
        const options = opConfig.json_schema.endsWith('.json')
            ? { with: { type: 'json' } }
            : undefined;
        const { default: schema } = await import(url.href, options);
        if (!isSimpleObject(schema)) {
            throw new Error('Expected a schema object as the default export');
        }
        return schema;
    } catch (err) {
        throw new TSError(err, { reason: `Could not load schema: ${opConfig.json_schema}` });
    }
}

function parsedDataTypeConfig(opConfig: DataGenerator): DTConfigWithDataGenOpts {
    if (opConfig.data_type_config) {
        return opConfig.data_type_config;
    } else {
        return defaultDataType(opConfig);
    }
}
