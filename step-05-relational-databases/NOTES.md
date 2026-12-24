Live MCP URL: to be added after deploying

# Step 05 notes

## From a messy spreadsheet to 3NF

The flat table `staging.flat_sales` has 1,207 rows for 480 orders, and repeats the customer's and product's details on every row. It has three anomalies (`npm run db:anomalies` shows them):

- **Update:** Blue Harbor Grocers moved, and only some rows were changed: 147 say Karachi and 41 say Lahore.
- **Delete:** cancelling Campus Canteen's only order also erases the customer.
- **Insert:** a product can't be added until somebody buys it.

| Form | Rule | Columns that broke it | Fix | Migration |
| --- | --- | --- | --- | --- |
| **1NF** | One value per cell | `product`, `category`, `unit_price`, `quantity` (five rows held lists) | One row per product: 1,207 rows became 1,220 | `0003` |
| **2NF** | Every fact depends on the whole key (order + product) | `order_date` and the customer columns need only the order; `category` needs only the product | Split into orders, products and order lines | `0004` |
| **3NF** | No fact depends on a non-key column | `customer_name` and `customer_city` depend on the customer, not the order | A `customers` table that orders point to | `0005` |

Total revenue is 73,962.02 after every form, so no sale was lost. Adding up only the readable rows of the flat table gives 72,821.08.

## Decisions

- **A copy on purpose:** `order_items.unit_price` is the price paid that day, and `products.list_price` is today's price. Some prices rose 8% on 1 July. Using today's prices for past orders would report 75,289.35, which is wrong.
- **Blue Harbor's city:** the city on the latest order wins (Lahore). This is a business decision to confirm with the client.
- **`categories` is a separate table** although `products` was already in 3NF: a category can exist before its products and is renamed in one place.
- **The company (`org_id`) is in every key**, so a row can't point at another company's row.
- **The server signs in as `app_reader`**, which can only read. Migrations run as the owner, from my machine.

## The final design

```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--|{ order_items : contains
    products ||--o{ order_items : "is sold in"
    categories ||--o{ products : groups

    customers {
        text org_id PK
        int customer_id PK
        text name
        text email "unique per company"
        text city
    }
    categories {
        text org_id PK
        int category_id PK
        text name "unique per company"
    }
    products {
        text org_id PK, FK
        int product_id PK
        int category_id FK
        text name "unique per company"
        numeric list_price "price today"
    }
    orders {
        text org_id PK, FK
        int order_id PK
        text order_ref "unique per company"
        int customer_id FK
        date order_date
    }
    order_items {
        text org_id PK, FK
        int order_id PK, FK
        int product_id PK, FK
        int quantity
        numeric unit_price "price paid"
    }
```

## Reflection
- **What I learned:**
- **What was hard, and how I got past it:**
- **What I will learn next on my own:**
