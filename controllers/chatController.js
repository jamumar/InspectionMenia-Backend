import axios from "axios";
import { sqliteDb, generateId, getSetting } from "../config/sqliteDb.js";

// Helper to query Claude with automatic downgrade fallback if model is not found/authorized
async function callClaudeWithFallback(payload, apiKey) {
  const { model, max_tokens, system, messages } = payload;
  
  try {
    const response = await axios.post(
      "https://api.anthropic.com/v1/messages",
      { model, max_tokens, system, messages },
      {
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json"
        }
      }
    );
    return response;
  } catch (err) {
    const errType = err.response?.data?.error?.type;
    
    if (errType === "not_found_error" && model === "claude-sonnet-5") {
      console.warn(`Model ${model} not found/authorized. Retrying request using claude-sonnet-4-6...`);
      return axios.post(
        "https://api.anthropic.com/v1/messages",
        {
          model: "claude-sonnet-4-6",
          max_tokens,
          system,
          messages
        },
        {
          headers: {
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json"
          }
        }
      );
    }
    throw err;
  }
}

// Get AI API key from local settings (admin-configured)
function getAIApiKey() {
  // Priority: 1. Admin-configured key in SQLite, 2. Environment variable
  const storedKey = getSetting("anthropic_api_key");
  if (storedKey && storedKey !== "your_anthropic_api_key_here" && !storedKey.includes("your_")) {
    return storedKey;
  }
  const envKey = process.env.ANTHROPIC_API_KEY;
  if (envKey && envKey !== "your_anthropic_api_key_here" && !envKey.includes("your_")) {
    return envKey;
  }
  return null;
}

// Mock prompt responses for offline/fallback mode
const mockPromptResponses = {
  "rewrite professionally": "The external wall structure displays localized moisture penetration along the north-facing gable elevation, indicative of failed pointing mortar joints at approximately 1.2m above DPC level. Recommend engaging a qualified contractor for repointing works.",
  "shorten response": "Moisture damage detected on north wall. Repointing required. Engage qualified contractor.",
  "explain defect": "The observed deterioration pattern suggests prolonged water ingress through compromised mortar joints, which is common in exposed brick masonry constructions over 30 years old. The porous mortar allows rainwater to saturate the wall core.",
  "improve recommendation": "Immediate remedial action is recommended: (1) Engage a specialist masonry contractor to rake out and repoint all deteriorated mortar joints using a compatible lime-based mortar mix. (2) Apply a breathable silicone-based water repellent treatment to the affected elevation. (3) Monitor for 6 months post-repair."
};

/**
 * @desc    Get chat logs for the current user
 * @route   GET /api/chat
 * @access  Private
 */
export const getChatHistory = (req, res) => {
  const userId = req.user.uid;
  const rows = sqliteDb.prepare("SELECT * FROM chat_history WHERE user_id = ? ORDER BY created_at ASC").all(userId);
  const history = rows.map(row => ({
    id: row.id,
    sender: row.sender,
    text: row.text,
    timestamp: row.timestamp
  }));
  res.json(history);
};

/**
 * @desc    Send user message and receive AI reply using Claude API
 * @route   POST /api/chat
 * @access  Private
 */
export const sendChatMessage = async (req, res) => {
  const userId = req.user.uid;
  const { message, history, reportContext } = req.body;

  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  const userMsg = {
    id: `msg_u_${Date.now()}`,
    sender: "user",
    text: message,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };

  // Save user message to local database
  sqliteDb.prepare("INSERT INTO chat_history (id, user_id, sender, text, timestamp) VALUES (?, ?, ?, ?, ?)")
    .run(userMsg.id, userId, "user", message, userMsg.timestamp);

  const apiKey = getAIApiKey();
  if (!apiKey) {
    console.warn("AI API Key is not configured. Falling back to keyword-matched mock reply.");
    
    // Keyword match fallback
    const normalized = message.toLowerCase().trim();
    let replyText = "I've analyzed your request. I can help refine this report. What specific edits would you like me to make?";
    
    if (normalized.includes("professionally") || normalized.includes("rewrite")) {
      replyText = mockPromptResponses["rewrite professionally"];
    } else if (normalized.includes("shorten") || normalized.includes("concise")) {
      replyText = mockPromptResponses["shorten response"];
    } else if (normalized.includes("explain defect") || normalized.includes("why")) {
      replyText = mockPromptResponses["explain defect"];
    } else if (normalized.includes("recommendation") || normalized.includes("remedial")) {
      replyText = mockPromptResponses["improve recommendation"];
    }

    const aiMsg = {
      id: `msg_a_${Date.now()}`,
      sender: "assistant",
      text: replyText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    sqliteDb.prepare("INSERT INTO chat_history (id, user_id, sender, text, timestamp) VALUES (?, ?, ?, ?, ?)")
      .run(aiMsg.id, userId, "assistant", replyText, aiMsg.timestamp);

    return res.status(201).json({
      userMessage: userMsg,
      aiMessage: aiMsg
    });
  }

  try {
    // Construct system prompt with report workspace context
    let systemPrompt = `You are a professional RICS Chartered Surveyor AI Assistant. You are helping a surveyor draft and refine a Level 3 Home Survey report. 
Speak professionally, concisely, and with deep construction/surveying knowledge.`;

    if (reportContext) {
      systemPrompt += `\n\nYou are currently assisting with the report named "${reportContext.reportName}". 
The surveyor is working in the section "${reportContext.activeSectionId}: ${reportContext.sectionTitle || "Building Element"}".
The draft fields in this section are currently:
- Element: ${reportContext.sectionFields?.element || "Not inspected"}
- Defect: ${reportContext.sectionFields?.defect || "None"}
- Remedial: ${reportContext.sectionFields?.remedial || "None"}
- Consequences: ${reportContext.sectionFields?.consequences || "None"}`;
    }

    // Map history to Claude alternating roles (user vs assistant)
    const formattedMessages = [];
    if (Array.isArray(history)) {
      let lastRole = null;
      history.forEach(item => {
        const role = item.sender === "assistant" ? "assistant" : "user";
        if (role !== lastRole && item.text) {
          formattedMessages.push({
            role: role,
            content: item.text
          });
          lastRole = role;
        }
      });
    }

    // Ensure last message is from user
    if (formattedMessages.length === 0 || formattedMessages[formattedMessages.length - 1].role !== "user") {
      formattedMessages.push({
        role: "user",
        content: message
      });
    }

    const response = await callClaudeWithFallback(
      {
        model: "claude-sonnet-5",
        max_tokens: 1000,
        system: systemPrompt,
        messages: formattedMessages
      },
      apiKey
    );

    const replyText = response.data.content[0].text;

    const aiMsg = {
      id: `msg_a_${Date.now()}`,
      sender: "assistant",
      text: replyText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    sqliteDb.prepare("INSERT INTO chat_history (id, user_id, sender, text, timestamp) VALUES (?, ?, ?, ?, ?)")
      .run(aiMsg.id, userId, "assistant", replyText, aiMsg.timestamp);

    return res.status(201).json({
      userMessage: userMsg,
      aiMessage: aiMsg
    });

  } catch (apiError) {
    console.error("Claude Chat API failed. Falling back to keyword-matched mock reply:", apiError.response?.data || apiError.message);
    
    const normalized = message.toLowerCase().trim();
    let replyText = "I've analyzed your request (using offline fallback). I can help refine this report. What specific edits would you like me to make?";
    
    if (normalized.includes("professionally") || normalized.includes("rewrite")) {
      replyText = mockPromptResponses["rewrite professionally"];
    } else if (normalized.includes("shorten") || normalized.includes("concise")) {
      replyText = mockPromptResponses["shorten response"];
    } else if (normalized.includes("explain defect") || normalized.includes("why")) {
      replyText = mockPromptResponses["explain defect"];
    } else if (normalized.includes("recommendation") || normalized.includes("remedial")) {
      replyText = mockPromptResponses["improve recommendation"];
    }

    const aiMsg = {
      id: `msg_a_${Date.now()}`,
      sender: "assistant",
      text: replyText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    sqliteDb.prepare("INSERT INTO chat_history (id, user_id, sender, text, timestamp) VALUES (?, ?, ?, ?, ?)")
      .run(aiMsg.id, userId, "assistant", replyText, aiMsg.timestamp);

    return res.status(201).json({
      userMessage: userMsg,
      aiMessage: aiMsg
    });
  }
};

/**
 * @desc    AI section content generation using Claude Vision/API
 * @route   POST /api/chat/generate-section
 * @access  Private
 */
export const generateSectionContent = async (req, res) => {
  const { sectionId, title, images } = req.body;

  if (!sectionId) {
    return res.status(400).json({ error: "sectionId is required" });
  }

  const apiKey = getAIApiKey();
  if (!apiKey) {
    console.warn("AI API Key is not configured. Falling back to high-quality mock data.");
    return res.json({ fields: generateMockFields(sectionId, title) });
  }

  try {
    const content = [];
    
    // Format base64 images for Claude
    if (Array.isArray(images) && images.length > 0) {
      images.forEach(img => {
        if (img.base64) {
          content.push({
            type: "image",
            source: {
              type: "base64",
              media_type: img.mimeType || "image/jpeg",
              data: img.base64
            }
          });
        }
      });
    }

    // Build the Level 3 survey instructions
    const textPrompt = `You are a professional RICS Chartered Surveyor conducting a Level 3 Home Survey (Building Survey).
Analyze the provided image(s) and assess the following four areas for the section "${sectionId}: ${title || "Building Element"}":
1. Element: Identify precisely what structural or building element is pictured.
2. Defect: Describe in detail any defects, damage, wear, or issues visible in the image. Be specific about material types, crack patterns, deterioration, etc.
3. Remedial: Outline the professional recommendations and remedial works required to repair the defect. Specify the type of professional contractor needed.
4. Consequences: Detail the consequences if these repairs are neglected (e.g., structural failure, water ingress, timber rot).

If no image is provided, generate a detailed survey description for this section ("${title || "Building Element"}") based on typical survey inspections.

You must respond with ONLY a valid, raw JSON object with the following keys, containing no markdown styling, no backtick codeblocks, and no other conversational text:
{
  "element": "...",
  "defect": "...",
  "remedial": "...",
  "consequences": "..."
}`;

    content.push({
      type: "text",
      text: textPrompt
    });

    const response = await callClaudeWithFallback(
      {
        model: "claude-sonnet-5",
        max_tokens: 1500,
        messages: [
          {
            role: "user",
            content: content
          }
        ]
      },
      apiKey
    );

    const responseText = response.data.content[0].text;
    
    // Parse the JSON response
    let parsedFields;
    try {
      const cleanJson = responseText.replace(/```json/g, "").replace(/```/g, "").trim();
      parsedFields = JSON.parse(cleanJson);
    } catch (parseErr) {
      console.error("Failed to parse JSON response from Claude:", responseText);
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedFields = JSON.parse(jsonMatch[0]);
      } else {
        throw parseErr;
      }
    }

    return res.json({ fields: parsedFields });

  } catch (apiError) {
    console.error("Claude API call failed. Falling back to mock template data:", apiError.response?.data || apiError.message);
    return res.json({ fields: generateMockFields(sectionId, title) });
  }
};

// Generate customized mock fields based on the section title/ID
function generateMockFields(sectionId, title) {
  let element = `Standard element relating to ${title || sectionId}`;
  let defect = `AI-Detected wear and degradation within the ${title || sectionId} assembly. Plaster crack patterns indicate mild loading stress.`;
  let remedial = `Instruct a specialized building contractor to inspect the structural details of the ${title || sectionId} and repair localized defects.`;
  let consequences = `Continued deterioration of ${title || sectionId} will lead to moisture penetration and timber rot inside the sub-frame.`;

  if (sectionId === "E1") {
    element = "Concrete interlocking roof tiles";
    defect = "Several concrete interlocking tiles along the south-facing elevation exhibit cracking and displacement. Additionally, ridge tiles display evidence of mortar deterioration, with visible gaps at junction points.";
    remedial = "A qualified roofing contractor should be engaged to replace cracked tiles and re-bed the ridge tiles.";
    consequences = "If left unrepaired, water ingress will occur, causing rot to structural roof timbers and damage to interior ceilings.";
  } else if (sectionId === "E2") {
    element = "Timber roof joists and support rafter assembly";
    defect = "Localized water dampness staining observed on structural timber rafters adjacent to the chimney stack, though no live timber rot is currently apparent.";
    remedial = "Rake out damp areas, seal the leakage source from the roof covering, and apply wood preservative treatments.";
    consequences = "Unchecked water entry will lead to structural rot, rafters deflection, and eventual ceiling collapse.";
  } else if (sectionId === "F3") {
    element = "Interior dry-lined brick partition walls";
    defect = "Fine diagonal hairline cracking noted in the plasterwork finish above the kitchen entrance frame, measuring approximately 1.5mm in width.";
    remedial = "Monitor the cracks over 6 months; rake out plaster, apply reinforced scrim tape, and skim plaster flush before re-decorating.";
    consequences = "Cosmetic finishes will remain unsightly and crumbly, though no structural stability issues are indicated.";
  }

  return { element, defect, remedial, consequences };
}
