import { extractNameViaLLM } from './src/lib/llmParser';
import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

async function runTest() {
  const testGroup = "10 黄凯恩 承品补习";
  console.log(`Testing SiliconFlow API on group name: "${testGroup}"...`);
  const startTime = Date.now();
  const name = await extractNameViaLLM(testGroup);
  const endTime = Date.now();
  
  console.log(`Result: "${name}"`);
  console.log(`Time taken: ${endTime - startTime}ms`);
}

runTest();
