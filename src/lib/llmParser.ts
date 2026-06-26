export async function extractNameViaLLM(groupName: string): Promise<string> {
  const apiKey = process.env.SILICONFLOW_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    console.warn('SILICONFLOW_API_KEY is not set, falling back to space.');
    return ' ';
  }

  const prompt = `你是一个信息提取助手。请从下面这段群名中提取出学生的真实中文名（不需要姓氏，只需名）。如果是英文名则直接输出。如果提取不到，请只输出"NONE"这四个字母，不要输出任何额外的标点、解释或废话。
群名：${groupName}`;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch('https://api.siliconflow.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'google/gemma-4-12B-it',
          messages: [
            { role: 'user', content: prompt }
          ],
          temperature: 0.1,
          max_tokens: 15
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        console.error(`SiliconFlow API Error: ${response.status} ${response.statusText}`);
        return ' ';
      }

      const data = await response.json() as {
        choices?: { message?: { content?: string } }[];
      };
      const resultText = data.choices?.[0]?.message?.content?.trim() || '';

      if (!resultText || resultText === 'NONE') {
        return ' ';
      }

      const cleanResult = resultText.replace(/^["']|["']$/g, '').trim();
      if (cleanResult.length > 30 || /[\r\n{}]/.test(cleanResult)) {
        return ' ';
      }

      return cleanResult;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('LLM parsing failed or timed out:', message);
    return ' ';
  }
}
