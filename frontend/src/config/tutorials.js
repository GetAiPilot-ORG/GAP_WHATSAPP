const tutorials = {
  dashboard: [
    ['FAOlAmyuhGs', 'WhatsAppPilot dashboard and setup'],
    ['nXOcUSo_3XY', 'GetAiPilot dashboard tour'],
  ],
  accounts: [
    ['qjNaz8gqRoo', 'Connect your number to the WhatsApp Business API'],
    ['4DFMki6rjTw', 'WhatsApp API rules and opt-in'],
  ],
  billing: [
    ['RHYgEaU3WIk', 'WhatsApp wallet and message pricing'],
    ['R_qIRA3hp0U', 'GetAiPilot plans and billing'],
  ],
  templates: [
    ['5kJ44a6TpQk', 'Set up a WhatsApp template'],
    ['vx6kEICVzSk', 'Write template content, variables and buttons'],
    ['URRSJ8fJ_yY', 'Submit a template and check approval status'],
  ],
  contacts: [['HIMZQVoIcpI', 'Add, import and organize contacts']],
  broadcasts: [['BLIg81yh3I8', 'Send your first WhatsApp broadcast']],
  chats: [
    ['Hmd-0xKQ1pQ', 'Reply to customers in the live inbox'],
    ['4DFMki6rjTw', 'WhatsApp API rules and opt-in'],
  ],
  flows: [['zyAfJjGu4eA', 'Build a WhatsApp chatbot flow']],
  team: [['oyEitfCmHnE', 'Set up roles, team inbox and chat assignment']],
  meetings: [['ZQOe613RmPk', 'Accept bookings and manage scheduled meetings']],
  settings: [['VfvbaTZDktg', 'Set up your business profile, alerts and AI knowledge base']],
  links: [['4wqOczJZGsY', 'Create a WhatsApp link with a pre-filled message']],
  support: [
    ['rNKn2zO7-Po', 'Find answers in the Help Center'],
    ['Xo-UmM7CAHA', 'Contact GetAiPilot support'],
  ],
  gettingStarted: [
    ['Gog9ndw5vMQ', 'Get to know GetAiPilot'],
    ['iAUelxq1JJw', 'Sign up and log in'],
    ['QaJ8ssJ8NCw', 'Open the five GetAiPilot products'],
  ],
};

tutorials.academy = [...new Map(Object.values(tutorials).flat().map(video => [video[0], video])).values()];

export default tutorials;
