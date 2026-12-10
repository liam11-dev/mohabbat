
require("dotenv").config();

const fs = require("fs");
const path = require("path");

const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  PermissionsBitField,
  Events
} = require("discord.js");

// ================= CLIENT =================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
    Partials.User,
    Partials.GuildMember
  ]
});

// ================= FILES =================

const CONFIG_PATH = path.join(__dirname, "config.json");
const LEVELS_PATH = path.join(__dirname, "levels.json");

const DEFAULT_CONFIG = {
  prefix: "!",
  botName: "Mohabbat",
  xpMin: 15,
  xpMax: 25,
  xpCooldownSeconds: 60,
  baseXP: 100,
  xpPerLevel: 50,
  levelUpChannelId: "",
  levelUpMessage: "🎉 Congratulations {user}! You reached Level {level}!",
  embedColor: "#9B59FF",
  rewards: {},
  colorRoles: [],
  colorPanelMessageId: "",
  colorPanelChannelId: "",
  colorPanelTitle: "🎨 Choose Your Color Role",
  colorPanelDescription:
    "React below to select your color role.\nYou can have only ONE color role at a time."
};

function loadJSON(file, fallback) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
    return structuredClone(fallback);
  }

  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    console.error("JSON loading error:", error);
    return structuredClone(fallback);
  }
}

let config = {
  ...DEFAULT_CONFIG,
  ...loadJSON(CONFIG_PATH, DEFAULT_CONFIG)
};

let levels = loadJSON(LEVELS_PATH, {});

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function saveLevels() {
  fs.writeFileSync(LEVELS_PATH, JSON.stringify(levels, null, 2));
}

// ================= HELPERS =================

const cooldowns = new Map();

function getXPNeeded(level) {
  return Number(config.baseXP) + level * Number(config.xpPerLevel);
}

function getMemberData(userId) {
  if (!levels[userId]) {
    levels[userId] = {
      xp: 0,
      level: 0,
      totalXP: 0
    };
  }

  return levels[userId];
}

function isValidRoleId(roleId) {
  return (
    typeof roleId === "string" &&
    /^\d{17,20}$/.test(roleId)
  );
}

// Supports normal, custom and animated custom emojis
function getEmojiName(reaction) {
  const emoji = reaction.emoji;

  if (emoji.id) {
    return `${emoji.animated ? "<a:" : "<:"}${emoji.name}:${emoji.id}>`;
  }

  return emoji.name;
}

function getColorRole(emoji) {
  return config.colorRoles.find(item => item.emoji === emoji);
}

function isPlaceholder(value) {
  return !value || value === "ROLE_ID_HERE";
}

// ================= LEVEL ANNOUNCEMENT =================

async function announceLevel(member, level) {
  if (!config.levelUpChannelId) return;

  try {
    const channel = await member.guild.channels.fetch(
      config.levelUpChannelId
    );

    if (!channel || !channel.isTextBased()) return;

    const text = config.levelUpMessage
      .replaceAll("{user}", `<@${member.id}>`)
      .replaceAll("{level}", String(level));

    await channel.send({ content: text });
  } catch (error) {
    console.error("Level announcement error:", error.message);
  }
}

// ================= LEVEL REWARDS =================

async function giveLevelReward(member, level) {
  const roleId = config.rewards[String(level)];

  if (isPlaceholder(roleId) || !isValidRoleId(roleId)) return;

  try {
    const role = await member.guild.roles.fetch(roleId);
    const botMember = member.guild.members.me;

    if (!role || !botMember) return;

    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      console.log("Missing Manage Roles permission.");
      return;
    }

    if (role.position >= botMember.roles.highest.position) {
      console.log("Level reward role is above bot role.");
      return;
    }

    await member.roles.add(role);
    console.log(`Level ${level} reward given to ${member.user.tag}`);
  } catch (error) {
    console.error("Level reward error:", error);
  }
}

// ================= COLOR PANEL =================

async function createColorPanel(message) {
  const validRoles = config.colorRoles.filter(item =>
    item.emoji &&
    isValidRoleId(item.roleId)
  );

  if (validRoles.length === 0) {
    return message.reply(
      "❌ Add valid emoji and role IDs in config.json first."
    );
  }

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle(config.colorPanelTitle)
    .setDescription(config.colorPanelDescription)
    .setFooter({ text: config.botName });

  const lines = [];

  for (const item of validRoles) {
    const role = await message.guild.roles.fetch(item.roleId).catch(() => null);

    if (role) {
      lines.push(`${item.emoji} — **${role.name}**`);
    }
  }

  embed.addFields({
    name: "Available Colors",
    value: lines.join("\n") || "No valid roles found."
  });

  const panel = await message.channel.send({
    embeds: [embed]
  });

  for (const item of validRoles) {
    try {
      await panel.react(item.emoji);
    } catch (error) {
      console.error(`Reaction failed for ${item.emoji}:`, error.message);
    }
  }

  config.colorPanelMessageId = panel.id;
  config.colorPanelChannelId = panel.channel.id;

  saveConfig();

  return message.reply("✅ Color role panel created!");
}

// ================= COLOR ROLE ASSIGNMENT =================

async function handleColorReaction(reaction, user) {
  if (user.bot) return;

  if (!config.colorPanelMessageId) return;

  if (reaction.message.id !== config.colorPanelMessageId) return;

  const emoji = getEmojiName(reaction);
  const selected = getColorRole(emoji);

  if (!selected || !isValidRoleId(selected.roleId)) return;

  try {
    const guild = reaction.message.guild;

    if (!guild) return;

    const member = await guild.members.fetch(user.id);
    const botMember = await guild.members.fetchMe();

    // Check bot permission
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      console.error("COLOR ERROR: Bot needs Manage Roles permission.");
      return;
    }

    // Fetch selected role
    const selectedRole = await guild.roles.fetch(selected.roleId);

    if (!selectedRole) {
      console.error("COLOR ERROR: Selected role ID does not exist.");
      return;
    }

    if (selectedRole.managed) {
      console.error("COLOR ERROR: This role is managed by an integration.");
      return;
    }

    // Check role hierarchy
    if (selectedRole.position >= botMember.roles.highest.position) {
      console.error(
        `COLOR ERROR: Move Mohabbat's bot role ABOVE ${selectedRole.name}.`
      );
      return;
    }

    // Give selected role first
    if (!member.roles.cache.has(selectedRole.id)) {
      await member.roles.add(
        selectedRole,
        "Selected color role through reaction panel"
      );

      console.log(
        `SUCCESS: Added ${selectedRole.name} to ${user.tag}`
      );
    }

    // Remove all other configured color roles
    const otherRoleIds = config.colorRoles
      .filter(item =>
        item.roleId !== selected.roleId &&
        isValidRoleId(item.roleId)
      )
      .map(item => item.roleId);

    const rolesToRemove = member.roles.cache.filter(role =>
      otherRoleIds.includes(role.id)
    );

    if (rolesToRemove.size > 0) {
      await member.roles.remove(
        rolesToRemove,
        "Switched color role"
      );

      console.log(`Removed old color roles from ${user.tag}`);
    }

    // Remove other color reactions
    for (const item of config.colorRoles) {
      if (item.emoji === emoji) continue;

      const otherReaction = reaction.message.reactions.cache.find(
        r => getEmojiName(r) === item.emoji
      );

      if (otherReaction) {
        await otherReaction.users.remove(user.id).catch(() => {});
      }
    }

  } catch (error) {
    console.error("========== COLOR ROLE ERROR ==========");
    console.error(error);
    console.error("======================================");
  }
}

// ================= COLOR ROLE REMOVE =================

async function handleColorReactionRemove(reaction, user) {
  if (user.bot) return;

  if (!config.colorPanelMessageId) return;

  if (reaction.message.id !== config.colorPanelMessageId) return;

  const emoji = getEmojiName(reaction);
  const selected = getColorRole(emoji);

  if (!selected || !isValidRoleId(selected.roleId)) return;

  try {
    const guild = reaction.message.guild;
    if (!guild) return;

    const member = await guild.members.fetch(user.id);

    if (member.roles.cache.has(selected.roleId)) {
      await member.roles.remove(
        selected.roleId,
        "Removed selected color reaction"
      );

      console.log(`Removed ${emoji} role from ${user.tag}`);
    }

  } catch (error) {
    console.error("COLOR REMOVE ERROR:", error);
  }
}

// ================= XP SYSTEM =================

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot) return;

  if (message.content.startsWith(config.prefix)) return;

  const now = Date.now();
  const last = cooldowns.get(message.author.id) || 0;

  if (now - last < Number(config.xpCooldownSeconds) * 1000) return;

  cooldowns.set(message.author.id, now);

  const data = getMemberData(message.author.id);

  const min = Number(config.xpMin);
  const max = Number(config.xpMax);

  const earnedXP = Math.floor(
    Math.random() * (max - min + 1)
  ) + min;

  data.xp += earnedXP;
  data.totalXP += earnedXP;

  while (data.xp >= getXPNeeded(data.level)) {
    data.xp -= getXPNeeded(data.level);
    data.level++;

    await announceLevel(message.member, data.level);
    await giveLevelReward(message.member, data.level);
  }

  saveLevels();
});

// ================= REACTION EVENTS =================

client.on(Events.MessageReactionAdd, async (reaction, user) => {
  if (reaction.partial) {
    try {
      await reaction.fetch();
    } catch (error) {
      console.error("Reaction fetch error:", error.message);
      return;
    }
  }

  await handleColorReaction(reaction, user);
});

client.on(Events.MessageReactionRemove, async (reaction, user) => {
  if (reaction.partial) {
    try {
      await reaction.fetch();
    } catch (error) {
      console.error("Reaction fetch error:", error.message);
      return;
    }
  }

  await handleColorReactionRemove(reaction, user);
});

// ================= PREFIX COMMANDS =================

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot) return;

  if (!message.content.startsWith(config.prefix)) return;

  const args = message.content
    .slice(config.prefix.length)
    .trim()
    .split(/\s+/);

  const command = (args.shift() || "").toLowerCase();

  // HELP
  if (command === "help") {
    const embed = new EmbedBuilder()
      .setColor(config.embedColor)
      .setTitle(`${config.botName} Commands`)
      .setDescription([
        `${config.prefix}help - Show commands`,
        `${config.prefix}rank [@user] - Check rank`,
        `${config.prefix}leaderboard - Server leaderboard`,
        `${config.prefix}colorpanel - Create color panel`,
        `${config.prefix}setlevelrole <level> <@role> - Set level reward`
      ].join("\n"));

    return message.reply({ embeds: [embed] });
  }

  // RANK
  if (command === "rank") {
    const target = message.mentions.users.first() || message.author;
    const data = getMemberData(target.id);

    const embed = new EmbedBuilder()
      .setColor(config.embedColor)
      .setTitle(`${target.username}'s Rank`)
      .setThumbnail(target.displayAvatarURL())
      .addFields(
        { name: "Level", value: String(data.level), inline: true },
        {
          name: "XP",
          value: `${data.xp}/${getXPNeeded(data.level)}`,
          inline: true
        },
        {
          name: "Total XP",
          value: String(data.totalXP),
          inline: true
        }
      );

    return message.reply({ embeds: [embed] });
  }

  // LEADERBOARD
  if (command === "leaderboard" || command === "lb") {
    const sorted = Object.entries(levels)
      .sort((a, b) =>
        Number(b[1].totalXP || 0) - Number(a[1].totalXP || 0)
      )
      .slice(0, 10);

    if (!sorted.length) {
      return message.reply("No leaderboard data yet.");
    }

    const lines = [];

    for (let i = 0; i < sorted.length; i++) {
      const [userId, data] = sorted[i];

      const member = await message.guild.members
        .fetch(userId)
        .catch(() => null);

      if (!member) continue;

      lines.push(
        `**${i + 1}.** ${member.user.username} — Level ${data.level} (${data.totalXP} XP)`
      );
    }

    const embed = new EmbedBuilder()
      .setColor(config.embedColor)
      .setTitle("🏆 Mohabbat Leaderboard")
      .setDescription(lines.join("\n") || "No members found.");

    return message.reply({ embeds: [embed] });
  }

  // COLOR PANEL
  if (command === "colorpanel") {
    if (!message.member.permissions.has(
      PermissionsBitField.Flags.ManageRoles
    )) {
      return message.reply("❌ You need Manage Roles permission.");
    }

    return createColorPanel(message);
  }

  // SET LEVEL ROLE
  if (command === "setlevelrole") {
    if (!message.member.permissions.has(
      PermissionsBitField.Flags.ManageRoles
    )) {
      return message.reply("❌ You need Manage Roles permission.");
    }

    const level = Number(args[0]);
    const role = message.mentions.roles.first();

    if (!Number.isInteger(level) || level < 1 || !role) {
      return message.reply(
        `Usage: ${config.prefix}setlevelrole <level> <@role>`
      );
    }

    const botMember = message.guild.members.me;

    if (role.position >= botMember.roles.highest.position) {
      return message.reply(
        "❌ Move my bot role above that role first."
      );
    }

    config.rewards[String(level)] = role.id;
    saveConfig();

    return message.reply(
      `✅ ${role.name} is now the reward for Level ${level}.`
    );
  }
});

// ================= READY =================

client.once(Events.ClientReady, () => {
  console.log("====================================");
  console.log(`${config.botName} is ONLINE!`);
  console.log(`Logged in as: ${client.user.tag}`);
  console.log(`Prefix: ${config.prefix}`);
  console.log("Leveling System: ON");
  console.log("Custom Color Roles: ON");
  console.log("====================================");

  client.user.setActivity("!help | Mohabbat", {
    type: 0
  });
});

// ================= ERROR HANDLING =================

process.on("unhandledRejection", error => {
  console.error("Unhandled Rejection:", error);
});

process.on("uncaughtException", error => {
  console.error("Uncaught Exception:", error);
});

// ================= LOGIN =================

if (!process.env.TOKEN) {
  console.error("TOKEN missing from .env file!");
  process.exit(1);
}

client.login(process.env.TOKEN);
